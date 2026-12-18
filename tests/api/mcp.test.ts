// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    lead: {
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("@/lib/rateLimit", () => ({
  rateLimit: vi.fn(async () => ({ allowed: true, remaining: 29, retryAfterMs: 0 })),
}));

vi.mock("@/lib/whatsapp", () => ({
  normalizePhone: (raw: string) => raw.replace(/\D/g, "").replace(/^0/, "62"),
  sendWA: vi.fn(async () => true),
}));

vi.mock("@/lib/tools/leadFinderCore", () => ({
  executeLeadFinderSearch: vi.fn(),
}));

import { POST } from "@/app/api/mcp/route";
import { prisma } from "@/lib/prisma";
import { sendWA } from "@/lib/whatsapp";
import { rateLimit } from "@/lib/rateLimit";
import { executeLeadFinderSearch } from "@/lib/tools/leadFinderCore";

const KEY = "test-secret-key";

function rpc(method: string, params: Record<string, unknown> = {}, token: string | null = KEY) {
  return new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

const callTool = (name: string, args: Record<string, unknown>) =>
  POST(rpc("tools/call", { name, arguments: args }));

async function toolResult(res: Response) {
  const body = await res.json();
  return body.result as { isError?: boolean; content: { text: string }[] };
}

describe("/api/mcp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MCP_API_KEY = KEY;
    vi.mocked(rateLimit).mockResolvedValue({ allowed: true, remaining: 29, retryAfterMs: 0 });
  });
  afterEach(() => {
    delete process.env.MCP_API_KEY;
  });

  it("503 jika MCP_API_KEY belum diset", async () => {
    delete process.env.MCP_API_KEY;
    expect((await POST(rpc("tools/list"))).status).toBe(503);
  });

  it("401 tanpa token atau token salah", async () => {
    expect((await POST(rpc("tools/list", {}, null))).status).toBe(401);
    expect((await POST(rpc("tools/list", {}, "salah"))).status).toBe(401);
  });

  it("429 saat rate limit request habis", async () => {
    vi.mocked(rateLimit).mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfterMs: 1000 });
    expect((await POST(rpc("tools/list"))).status).toBe(429);
  });

  it("mendaftarkan semua tool", async () => {
    const res = await POST(rpc("tools/list"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const names = body.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(["list_leads", "save_lead", "search_leads", "send_whatsapp", "update_lead"]);
  });

  it("search_leads menandai lead tersimpan dan memfilter yang punya website", async () => {
    vi.mocked(executeLeadFinderSearch).mockResolvedValue({
      fullQuery: "klinik di Kediri",
      rawTotal: 2,
      searchQueries: 1,
      usedBias: true,
      places: [
        { placeId: "a", name: "Klinik A", phone: "0811111111", website: null, hasWebsite: false, businessStatus: "OPERATIONAL" },
        { placeId: "b", name: "Klinik B", phone: "0822222222", website: "https://b.id", hasWebsite: true, businessStatus: "OPERATIONAL" },
      ] as never,
    });
    vi.mocked(prisma.lead.findMany).mockResolvedValueOnce([{ whatsapp: "62811111111" }] as never);

    const result = await toolResult(
      await callTool("search_leads", { query: "klinik", city: "Kediri", onlyWithoutWebsite: true }),
    );
    const data = JSON.parse(result.content[0].text);
    expect(data.places).toHaveLength(1);
    expect(data.places[0]).toMatchObject({ name: "Klinik A", alreadySaved: true });
  });

  it("send_whatsapp menolak lead yang opt-out", async () => {
    vi.mocked(prisma.lead.findUnique).mockResolvedValue({
      id: "l1", whatsapp: "6281", businessName: "X", doNotContact: false, waOptInStatus: "OPTED_OUT",
    } as never);
    const result = await toolResult(await callTool("send_whatsapp", { leadId: "l1", message: "Halo kak, salam kenal" }));
    expect(result.isError).toBe(true);
    expect(sendWA).not.toHaveBeenCalled();
  });

  it("send_whatsapp menolak saat batas harian habis", async () => {
    vi.mocked(prisma.lead.findUnique).mockResolvedValue({
      id: "l1", whatsapp: "6281", businessName: "X", doNotContact: false, waOptInStatus: "UNKNOWN",
    } as never);
    vi.mocked(rateLimit)
      .mockResolvedValueOnce({ allowed: true, remaining: 59, retryAfterMs: 0 }) // request limit
      .mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfterMs: 1000 }); // daily WA cap
    const result = await toolResult(await callTool("send_whatsapp", { leadId: "l1", message: "Halo kak, salam kenal" }));
    expect(result.isError).toBe(true);
    expect(sendWA).not.toHaveBeenCalled();
  });

  it("send_whatsapp mengirim 1 pesan dan mencatat lastContactedAt", async () => {
    vi.mocked(prisma.lead.findUnique).mockResolvedValue({
      id: "l1", whatsapp: "6281234567890", businessName: "Klinik A", doNotContact: false, waOptInStatus: "UNKNOWN",
    } as never);
    const result = await toolResult(await callTool("send_whatsapp", { leadId: "l1", message: "Halo kak, salam kenal" }));
    expect(result.isError).toBeFalsy();
    expect(sendWA).toHaveBeenCalledWith("6281234567890", "Halo kak, salam kenal");
    expect(prisma.lead.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "l1" }, data: { lastContactedAt: expect.any(Date) } }),
    );
  });
});
