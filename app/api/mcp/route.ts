import { createHash, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rateLimit";
import { getConfig } from "@/lib/runtimeConfig";
import { normalizePhone, sendWA } from "@/lib/whatsapp";
import { executeLeadFinderSearch } from "@/lib/tools/leadFinderCore";

/**
 * MCP endpoint so Claude (or any MCP client) can use the admin Lead Finder.
 * Auth: `Authorization: Bearer <MCP_API_KEY>`. Not under /api/admin, so the
 * proxy.ts session guard does not apply — the token is the only gate.
 * Stateless: a fresh server + transport per request (fits serverless).
 */

const REQUESTS_PER_MINUTE = 60;
const WA_SENDS_PER_DAY = 30; // shortcut: fixed daily cap, move to SiteSetting if it needs tuning

const sha256 = (s: string) => createHash("sha256").update(s).digest();

function isAuthorized(req: Request, apiKey: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  // Hash both sides so lengths match and the compare is constant-time.
  return token.length > 0 && timingSafeEqual(sha256(token), sha256(apiKey));
}

const ok = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});
const fail = (message: string) => ({
  content: [{ type: "text" as const, text: message }],
  isError: true,
});

function buildServer() {
  const server = new McpServer({ name: "mfweb-lead-finder", version: "1.0.0" });

  server.registerTool(
    "search_leads",
    {
      title: "Cari prospek di Google Maps",
      description:
        "Cari bisnis lokal lewat Lead Finder MFWEB (Google Places). Setiap panggilan memakai kuota Google Places API berbayar; mode 'deep' memakai jauh lebih banyak request. Hasil menandai bisnis yang sudah tersimpan sebagai lead.",
      inputSchema: {
        query: z.string().min(2).max(80).describe("Jenis usaha, mis. 'klinik gigi'"),
        city: z.string().min(2).max(60).describe("Kota, mis. 'Kediri'"),
        mode: z.enum(["standard", "deep"]).default("standard"),
        onlyWithoutWebsite: z.boolean().default(false).describe("Hanya bisnis yang belum punya website"),
        limit: z.number().int().min(1).max(60).default(20),
      },
    },
    async ({ query, city, mode, onlyWithoutWebsite, limit }) => {
      try {
        const result = await executeLeadFinderSearch({ query, city, mode });
        const places = result.places.map((p) => ({
          ...p,
          phoneNorm: p.phone ? normalizePhone(p.phone) : "",
        }));

        const phones = places.map((p) => p.phoneNorm).filter(Boolean);
        if (phones.length > 0) {
          const existing = await prisma.lead.findMany({
            where: { whatsapp: { in: phones } },
            select: { whatsapp: true },
          });
          const saved = new Set(existing.map((e) => e.whatsapp));
          for (const p of places) p.alreadySaved = !!p.phoneNorm && saved.has(p.phoneNorm);
        }

        const filtered = places
          .filter((p) => p.businessStatus !== "CLOSED_PERMANENTLY")
          .filter((p) => !onlyWithoutWebsite || !p.hasWebsite)
          .slice(0, limit);

        return ok({ fullQuery: result.fullQuery, total: filtered.length, places: filtered });
      } catch (err) {
        console.error("[MCP search_leads]", err);
        return fail(`Pencarian gagal: ${(err as Error).message}`);
      }
    },
  );

  server.registerTool(
    "save_lead",
    {
      title: "Simpan prospek sebagai lead",
      description: "Simpan satu bisnis ke daftar Lead MFWEB. Duplikat (nomor WA sama) tidak dibuat ulang.",
      inputSchema: {
        businessName: z.string().min(1).max(200),
        whatsapp: z.string().min(6).max(30).describe("Nomor telepon/WA dari hasil pencarian"),
        name: z.string().max(120).optional().describe("Nama kontak; default = nama usaha"),
        currentWebsite: z.string().max(300).optional(),
        notes: z.string().max(2000).optional(),
      },
    },
    async ({ businessName, whatsapp, name, currentWebsite, notes }) => {
      const phone = normalizePhone(whatsapp);
      if (phone.length < 10) return fail("Nomor WhatsApp tidak valid.");

      const existing = await prisma.lead.findFirst({ where: { whatsapp: phone } });
      if (existing) return ok({ created: false, lead: existing });

      const lead = await prisma.lead.create({
        data: {
          name: name?.trim() || businessName,
          businessName,
          whatsapp: phone,
          currentWebsite: currentWebsite || null,
          notes: notes ?? null,
          status: "NEW",
        },
      });
      return ok({ created: true, lead });
    },
  );

  server.registerTool(
    "list_leads",
    {
      title: "Lihat lead tersimpan",
      description: "Daftar lead MFWEB dengan filter.",
      inputSchema: {
        q: z.string().max(100).optional().describe("Cari nama usaha / nomor"),
        status: z.enum(["NEW", "FOLLOWUP", "DEAL", "CLOSED"]).optional(),
        hasWebsite: z.enum(["yes", "no", "any"]).default("any"),
        neverContacted: z.boolean().default(false),
        limit: z.number().int().min(1).max(50).default(20),
      },
    },
    async ({ q, status, hasWebsite, neverContacted, limit }) => {
      const leads = await prisma.lead.findMany({
        where: {
          ...(status ? { status } : {}),
          ...(hasWebsite === "yes" ? { currentWebsite: { not: null } } : {}),
          ...(hasWebsite === "no" ? { currentWebsite: null } : {}),
          ...(neverContacted ? { lastContactedAt: null } : {}),
          ...(q
            ? {
                OR: [
                  { businessName: { contains: q, mode: "insensitive" as const } },
                  { name: { contains: q, mode: "insensitive" as const } },
                  { whatsapp: { contains: q } },
                ],
              }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
          id: true, name: true, businessName: true, whatsapp: true, currentWebsite: true,
          status: true, notes: true, lastContactedAt: true, waOptInStatus: true,
          doNotContact: true, createdAt: true,
        },
      });
      return ok({ total: leads.length, leads });
    },
  );

  server.registerTool(
    "update_lead",
    {
      title: "Perbarui lead",
      description: "Ubah status/catatan lead, atau tandai sudah dihubungi (mis. setelah kirim manual).",
      inputSchema: {
        id: z.string().min(1),
        status: z.enum(["NEW", "FOLLOWUP", "DEAL", "CLOSED"]).optional(),
        notes: z.string().max(2000).optional(),
        markContacted: z.boolean().default(false),
      },
    },
    async ({ id, status, notes, markContacted }) => {
      const exists = await prisma.lead.findUnique({ where: { id }, select: { id: true } });
      if (!exists) return fail("Lead tidak ditemukan.");
      const lead = await prisma.lead.update({
        where: { id },
        data: {
          ...(status ? { status } : {}),
          ...(notes !== undefined ? { notes } : {}),
          ...(markContacted ? { lastContactedAt: new Date() } : {}),
        },
      });
      return ok({ lead });
    },
  );

  server.registerTool(
    "send_whatsapp",
    {
      title: "Kirim 1 pesan WhatsApp ke lead",
      description:
        "Kirim SATU pesan WhatsApp (via Fonnte, dari nomor bisnis MFWEB) ke satu lead tersimpan. Tunjukkan isi pesan ke pengguna dan dapatkan persetujuannya sebelum memanggil. Ditolak untuk lead yang opt-out atau doNotContact. Batas harian berlaku.",
      inputSchema: {
        leadId: z.string().min(1),
        message: z.string().min(10).max(1500),
      },
    },
    async ({ leadId, message }) => {
      const lead = await prisma.lead.findUnique({ where: { id: leadId } });
      if (!lead) return fail("Lead tidak ditemukan.");
      if (lead.doNotContact || lead.waOptInStatus === "OPTED_OUT") {
        return fail("Lead ini meminta tidak dihubungi (opt-out / doNotContact). Pesan tidak dikirim.");
      }

      const today = new Date().toISOString().slice(0, 10);
      const quota = await rateLimit(`mcp:wa:${today}`, WA_SENDS_PER_DAY, 24 * 60 * 60 * 1000);
      if (!quota.allowed) return fail(`Batas ${WA_SENDS_PER_DAY} pesan per hari tercapai. Coba lagi besok.`);

      const sent = await sendWA(lead.whatsapp, message);
      if (!sent) return fail("Gagal mengirim lewat Fonnte (cek device/API key). Pesan tidak terkirim.");

      await prisma.lead.update({ where: { id: leadId }, data: { lastContactedAt: new Date() } });
      return ok({ sent: true, to: lead.businessName, remainingToday: quota.remaining });
    },
  );

  return server;
}

async function handle(req: Request): Promise<Response> {
  const apiKey = await getConfig("mcp_api_key");
  if (!apiKey) return Response.json({ error: "MCP belum diaktifkan" }, { status: 503 });
  if (!isAuthorized(req, apiKey)) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const limit = await rateLimit("mcp:requests", REQUESTS_PER_MINUTE, 60_000);
  if (!limit.allowed) return Response.json({ error: "Terlalu banyak request" }, { status: 429 });

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await buildServer().connect(transport);
  return transport.handleRequest(req);
}

export { handle as GET, handle as POST, handle as DELETE };
