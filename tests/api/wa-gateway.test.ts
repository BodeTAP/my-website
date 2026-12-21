import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { siteSetting: { findMany: vi.fn(async () => []) } } }));
vi.mock("@/lib/waInbound", () => ({
  handleInboundText: vi.fn(async () => ({ ok: true, optedIn: true })),
  findLeadsBySender: vi.fn(async () => []),
}));

vi.mock("@/lib/automation/outreach", () => ({
  handleInboundReply: vi.fn(async () => ({})),
  handleInboundMedia: vi.fn(async () => ({})),
  handleManualSend: vi.fn(async () => ({})),
}));
vi.mock("@/lib/email", () => ({ sendAdminAlertEmail: vi.fn(async () => undefined) }));

// `after` needs a request scope; run the callback inline for tests.
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (fn: () => unknown) => void fn(),
}));

vi.mock("@/lib/whatsapp", () => ({
  sendWA: vi.fn(async () => true),
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/webhooks/wa-gateway/route";
import { findLeadsBySender, handleInboundText } from "@/lib/waInbound";
import { handleInboundMedia, handleManualSend } from "@/lib/automation/outreach";
import { sendAdminAlertEmail } from "@/lib/email";
import { sendWA } from "@/lib/whatsapp";

const SECRET = "test-secret-123";

function makeRequest(body: unknown, secret: string | null = SECRET) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret) headers["x-webhook-secret"] = secret;
  return new NextRequest("http://localhost/api/webhooks/wa-gateway", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

const textMessage = {
  from: "6281234567890@c.us",
  body: "YA",
  fromMe: false,
  isGroupMsg: false,
  type: "chat",
};

describe("POST /api/webhooks/wa-gateway", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("WA_GATEWAY_WEBHOOK_SECRET", SECRET);
    vi.stubEnv("ADMIN_WHATSAPP_NUMBER", "6280000000000");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("returns 503 when the secret is not configured", async () => {
    vi.stubEnv("WA_GATEWAY_WEBHOOK_SECRET", "");
    const res = await POST(makeRequest({ event: "message", payload: textMessage }));
    expect(res.status).toBe(503);
  });

  it("rejects missing or wrong secret", async () => {
    expect((await POST(makeRequest({}, null))).status).toBe(401);
    expect((await POST(makeRequest({}, "wrong-secret-xyz"))).status).toBe(401);
    expect(handleInboundText).not.toHaveBeenCalled();
  });

  it.each(["message", "onMessage", "message.received"])("handles %s events (flat and {message} payloads)", async (event) => {
    await POST(makeRequest({ event, payload: textMessage }));
    await POST(makeRequest({ event, payload: { ctx: {}, message: textMessage } }));
    expect(handleInboundText).toHaveBeenCalledTimes(2);
    expect(handleInboundText).toHaveBeenCalledWith(
      expect.objectContaining({ text: "YA", sender: "6281234567890@c.us", source: "wa_gateway" }),
    );
  });

  it("resolves the phone number when `from` is a privacy @lid id", async () => {
    // Shape observed from a real open-wa v5 session.
    const lidMessage = {
      ...textMessage,
      from: "84576596660477@lid",
      sender: { id: "6282221682343@c.us", phoneNumber: "6282221682343@c.us" },
    };
    await POST(makeRequest({ event: "message.received", payload: lidMessage }));
    expect(handleInboundText).toHaveBeenCalledWith(expect.objectContaining({ sender: "6282221682343@c.us" }));
  });

  it.each([
    ["own message", { ...textMessage, fromMe: true }],
    ["group message", { ...textMessage, isGroupMsg: true }],
    ["media", { ...textMessage, type: "image" }],
    ["lid sender", { ...textMessage, from: "123456789@lid" }],
    ["empty body", { ...textMessage, body: "  " }],
  ])("ignores %s", async (_label, payload) => {
    const res = await POST(makeRequest({ event: "message", payload }));
    expect(res.status).toBe(200);
    expect(handleInboundText).not.toHaveBeenCalled();
  });

  it("ignores unrelated events", async () => {
    const res = await POST(makeRequest({ event: "ack.changed", payload: {} }));
    expect(await res.json()).toMatchObject({ ignored: "ack.changed" });
    expect(handleInboundText).not.toHaveBeenCalled();
  });

  it("alerts the admin on logout", async () => {
    await POST(makeRequest({ event: "session.logout", payload: {} }));
    expect(sendWA).toHaveBeenCalledWith("6280000000000", expect.stringContaining("logout"));
  });

  it("emails and messages the admin on a sustained disconnect and on recovery", async () => {
    vi.stubEnv("ADMIN_EMAIL", "owner@example.com");
    await POST(makeRequest({ event: "session.disconnected", payload: { since: Date.now() } }));
    expect(sendAdminAlertEmail).toHaveBeenCalledWith("owner@example.com", expect.stringContaining("terputus"), expect.any(String));
    expect(sendWA).toHaveBeenCalledWith("6280000000000", expect.stringContaining("terputus"));
    await POST(makeRequest({ event: "session.restored", payload: {} }));
    expect(sendAdminAlertEmail).toHaveBeenLastCalledWith("owner@example.com", expect.stringContaining("tersambung lagi"), expect.any(String));
  });

  it("hands media from a lead in conversation to the owner, without opt-in processing", async () => {
    vi.mocked(findLeadsBySender).mockResolvedValueOnce([{ id: "lead1", outreachStage: "CONVERSING" }] as never);
    const res = await POST(makeRequest({ event: "message.received", payload: { ...textMessage, type: "audio", body: "" } }));
    expect(await res.json()).toMatchObject({ handled: "media" });
    expect(handleInboundMedia).toHaveBeenCalledWith("lead1", "audio", "");
    expect(handleInboundText).not.toHaveBeenCalled();
  });

  it("logs messages typed on the gateway phone against outreach leads", async () => {
    vi.mocked(findLeadsBySender).mockResolvedValueOnce([
      { id: "lead1", outreachStage: "CONVERSING" },
      { id: "lead2", outreachStage: null },
    ] as never);
    const payload = { to: "6281234567890@c.us", body: "Siap kak, saya telepon ya", fromMe: true, type: "chat" };
    await POST(makeRequest({ event: "message.sent", payload }));
    expect(findLeadsBySender).toHaveBeenCalledWith("6281234567890@c.us");
    expect(handleManualSend).toHaveBeenCalledTimes(1);
    expect(handleManualSend).toHaveBeenCalledWith("lead1", "Siap kak, saya telepon ya");
    expect(handleInboundText).not.toHaveBeenCalled();
  });
});
