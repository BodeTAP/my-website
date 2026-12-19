import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { requireApiPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getConfig } from "@/lib/runtimeConfig";
import { getAdminPhone, getSiteSettings } from "@/lib/siteSettings";
import { normalizePhone, sendWA } from "@/lib/whatsapp";
import { geminiJson } from "@/lib/automation/gemini";
import { runScout, runSendOne } from "@/lib/automation/outreach";
import { startOfWibDay } from "@/lib/automation/guards";

async function guard() {
  if (await requireAdmin()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return requireApiPermission("ai_settings");
}

/** Gateway state, pipeline counters, and which keys are configured (never the keys themselves). */
export async function GET() {
  const denied = await guard();
  if (denied) return denied;

  const [url, apiKey, gemini, places, provider] = await Promise.all([
    getConfig("wa_gateway_url"),
    getConfig("wa_gateway_api_key"),
    getConfig("gemini_api_key"),
    getConfig("google_places_api_key"),
    getConfig("wa_provider"),
  ]);

  let gateway: Record<string, unknown> = { configured: !!(url && apiKey), reachable: false };
  if (url && apiKey) {
    try {
      const health = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) });
      const h = (await health.json()) as { connected?: boolean; waitingForQr?: boolean };
      gateway = { configured: true, reachable: true, connected: !!h.connected, waitingForQr: !!h.waitingForQr };
      if (h.waitingForQr) {
        const qr = await fetch(`${url}/qr`, { headers: { "X-API-Key": apiKey }, signal: AbortSignal.timeout(5000) });
        if (qr.ok) gateway.pairingCode = ((await qr.json()) as { pairingCode?: string | null }).pairingCode ?? null;
      }
    } catch {
      gateway = { configured: true, reachable: false };
    }
  }

  const [stages, sentToday, ready, queue] = await Promise.all([
    prisma.lead.groupBy({ by: ["outreachStage"], where: { outreachStage: { not: null } }, _count: true }),
    prisma.leadMessage.count({ where: { direction: "OUT", kind: "OPENER", createdAt: { gte: startOfWibDay() } } }),
    prisma.lead.findMany({
      where: { outreachStage: "READY" },
      orderBy: { updatedAt: "desc" },
      take: 5,
      select: { id: true, businessName: true, whatsapp: true, outreachNote: true },
    }),
    prisma.lead.findMany({
      where: { outreachStage: "QUEUED" },
      orderBy: { createdAt: "asc" }, // same order runSendOne picks them
      take: 20,
      select: { id: true, businessName: true, whatsapp: true, outreachFacts: true },
    }),
  ]);

  return NextResponse.json({
    provider: provider || "fonnte",
    gateway,
    configured: { gemini: !!gemini, places: !!places },
    stages: Object.fromEntries(stages.map((s) => [s.outreachStage, s._count])),
    sentToday,
    ready,
    queue,
  });
}

const actionSchema = z.object({
  action: z.enum(["test_wa", "test_gemini", "run_scout", "run_send", "skip_lead"]),
  leadId: z.string().min(1).optional(),
});

/** Manual one-shot actions for checking the setup from the admin page. */
export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;

  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Aksi tidak valid" }, { status: 400 });

  try {
    switch (parsed.data.action) {
      case "test_wa": {
        const phone = getAdminPhone(await getSiteSettings());
        if (!phone) return NextResponse.json({ ok: false, message: "Nomor WA admin belum diisi (Template Komunikasi → Notifikasi WhatsApp)." });
        const text = "✅ Tes dari MFWEB: koneksi WhatsApp berfungsi.";
        // With the gateway selected, test it alone: sendWA would silently fall back to Fonnte and hide the problem.
        if ((await getConfig("wa_provider")) === "gateway") {
          const [url, key] = await Promise.all([getConfig("wa_gateway_url"), getConfig("wa_gateway_api_key")]);
          if (!url || !key) return NextResponse.json({ ok: false, message: "URL atau API key gateway belum tersimpan." });
          try {
            const res = await fetch(`${url}/api/sendText`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-API-Key": key },
              body: JSON.stringify({ to: `${normalizePhone(phone)}@c.us`, content: text }),
              signal: AbortSignal.timeout(20_000),
            });
            const body = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
            if (res.ok && body.success) return NextResponse.json({ ok: true, message: `Terkirim lewat Gateway ke ${phone}.` });
            const hint = res.status === 401 ? "API key tidak cocok dengan .env gateway di VPS." : res.status === 503 ? "Sesi WhatsApp di VPS belum login." : "";
            return NextResponse.json({ ok: false, message: `Gateway menjawab ${res.status}: ${body.error ?? "tanpa pesan"}. ${hint}`.trim() });
          } catch (err) {
            return NextResponse.json({ ok: false, message: `Gateway tidak terjangkau: ${(err as Error).message}` });
          }
        }
        const ok = await sendWA(phone, text);
        return NextResponse.json({ ok, message: ok ? `Terkirim lewat Fonnte ke ${phone}.` : "Gagal mengirim, cek device/API key Fonnte." });
      }
      case "test_gemini": {
        const out = await geminiJson('Balas JSON {"ok": true}.', "ping", z.object({ ok: z.boolean() }));
        return NextResponse.json({ ok: out.ok, message: "Gemini merespons dengan benar." });
      }
      case "skip_lead": {
        if (!parsed.data.leadId) return NextResponse.json({ error: "leadId wajib" }, { status: 400 });
        // Only queued leads: a lead already contacted must keep its conversation state.
        const { count } = await prisma.lead.updateMany({
          where: { id: parsed.data.leadId, outreachStage: "QUEUED" },
          data: { outreachStage: "STOPPED", outreachNote: "Dilewati manual dari antrean" },
        });
        return NextResponse.json({ ok: count > 0, message: count > 0 ? "Lead dikeluarkan dari antrean." : "Lead tidak ada di antrean." });
      }
      case "run_scout":
        return NextResponse.json({ ok: true, result: await runScout() });
      case "run_send":
        return NextResponse.json({ ok: true, result: await runSendOne() });
    }
  } catch (err) {
    return NextResponse.json({ ok: false, message: (err as Error).message });
  }
}
