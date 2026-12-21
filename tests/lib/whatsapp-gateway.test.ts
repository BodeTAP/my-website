import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { siteSetting: { findMany: vi.fn(async () => []) } } }));
vi.mock("@/lib/getFonnteKey", () => ({ getFonnteKey: vi.fn(async () => "fonnte-key") }));
vi.mock("@/lib/fonnte", () => ({ fonnteValidateNumbers: vi.fn(async () => ({ status: true, not_registered: ["628999999999"] })) }));

import { notOnWhatsApp, sendWA } from "@/lib/whatsapp";

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("sendWA provider switch", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("WA_GATEWAY_URL", "https://wa.example.com/");
    vi.stubEnv("WA_GATEWAY_API_KEY", "gw-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses Fonnte when WA_PROVIDER is not gateway", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: true }));
    expect(await sendWA("08123456789", "hi")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.fonnte.com/send");
  });

  it("sends through the gateway with a normalized chat id", async () => {
    vi.stubEnv("WA_PROVIDER", "gateway");
    fetchMock.mockResolvedValue(jsonResponse({ success: true, data: "msgid" }));
    expect(await sendWA("08123456789", "hi")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://wa.example.com/api/sendText");
    expect(init.headers["X-API-Key"]).toBe("gw-key");
    expect(JSON.parse(init.body)).toEqual({ to: "628123456789@c.us", content: "hi" });
  });

  it("falls back to Fonnte when the gateway fails", async () => {
    vi.stubEnv("WA_PROVIDER", "gateway");
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: "not ready" }, 503))
      .mockResolvedValueOnce(jsonResponse({ status: true }));
    expect(await sendWA("08123456789", "hi")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe("https://api.fonnte.com/send");
  });

  it("never falls back to Fonnte for gateway-only sends, and passes typing/read options", async () => {
    vi.stubEnv("WA_PROVIDER", "gateway");
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "not ready" }, 503));
    expect(await sendWA("08123456789", "hi", undefined, { gatewayOnly: true, typingMs: 5000, markRead: true })).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ to: "628123456789@c.us", content: "hi", typingMs: 5000, markRead: true });
  });

  it("checks WhatsApp registration through the gateway, falling back to Fonnte", async () => {
    vi.stubEnv("WA_PROVIDER", "gateway");
    fetchMock.mockResolvedValueOnce(jsonResponse({ registered: ["628123456789"], notRegistered: ["628111111111"] }));
    expect([...(await notOnWhatsApp(["08123456789", "08111111111"]))]).toEqual(["628111111111"]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://wa.example.com/api/checkNumbers");

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "down" }, 503));
    expect([...(await notOnWhatsApp(["08123456789"]))]).toEqual(["628999999999"]);
  });

  it("rejects invalid numbers before any network call", async () => {
    vi.stubEnv("WA_PROVIDER", "gateway");
    expect(await sendWA("123", "hi")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
