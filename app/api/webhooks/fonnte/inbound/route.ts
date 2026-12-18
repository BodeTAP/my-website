import { NextRequest, NextResponse } from "next/server";
import { handleInboundText } from "@/lib/waInbound";

type WebhookPayload = Record<string, unknown>;

function pickString(payload: WebhookPayload, keys: string[]): string | null {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }

  const data = payload.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return pickString(data as WebhookPayload, keys);
  }

  return null;
}

async function readWebhookPayload(req: NextRequest): Promise<WebhookPayload> {
  const contentType = req.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    return await req.json() as WebhookPayload;
  }

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const form = await req.formData();
    return Object.fromEntries(Array.from(form.entries()).map(([key, value]) => [key, String(value)]));
  }

  const text = await req.text();
  if (!text.trim()) return {};

  try {
    return JSON.parse(text) as WebhookPayload;
  } catch {
    return Object.fromEntries(new URLSearchParams(text).entries());
  }
}

function webhookSecretMatches(req: NextRequest): boolean {
  const expected = process.env.FONNTE_WEBHOOK_SECRET;
  if (!expected) return true;

  const provided =
    req.headers.get("x-webhook-secret") ??
    req.headers.get("x-fonnte-secret") ??
    req.nextUrl.searchParams.get("secret");

  return provided === expected;
}

export async function POST(req: NextRequest) {
  if (!webhookSecretMatches(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const payload = await readWebhookPayload(req);
    const text = pickString(payload, ["message", "Message", "text", "Text", "body", "Body", "content", "msg"]);
    const sender = pickString(payload, ["sender", "Sender", "from", "phone", "whatsapp", "number", "target"]);
    // `device` = nomor WA device yang menerima pesan (dikirim Fonnte di payload)
    const deviceNumber = pickString(payload, ["device", "Device", "deviceNumber", "device_number"]) ?? "";

    if (!text || !sender) {
      console.warn("[Fonnte Inbound Webhook] Invalid payload", {
        keys: Object.keys(payload),
        hasText: Boolean(text),
        hasSender: Boolean(sender),
      });
      return NextResponse.json({ ok: false, error: "Invalid payload" }, { status: 400 });
    }

    return NextResponse.json(
      await handleInboundText({ text, sender, deviceNumber, source: "fonnte_webhook", logTag: "Fonnte Inbound Webhook" }),
    );
  } catch (err) {
    console.error("[Fonnte Inbound Webhook]", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
