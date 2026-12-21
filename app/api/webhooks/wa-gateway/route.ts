import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse, after } from "next/server";
import { handleInboundMedia, handleInboundReply, handleManualSend } from "@/lib/automation/outreach";
import { sendAdminAlertEmail } from "@/lib/email";
import { clearConfigCache, getConfig } from "@/lib/runtimeConfig";
import { getAdminPhone, getSiteSettings } from "@/lib/siteSettings";
import { findLeadsBySender, handleInboundText } from "@/lib/waInbound";
import { sendWA } from "@/lib/whatsapp";

// Envelope sent by @open-wa/integration-webhook (wa-gateway/).
type Envelope = { event?: string; payload?: unknown };
type WaMessage = {
  from?: string;
  to?: string;
  body?: string;
  fromMe?: boolean;
  isGroupMsg?: boolean;
  type?: string;
  sender?: { id?: string; phoneNumber?: string };
};

// open-wa uses both legacy (onMessage) and v5 (message.received) event names.
const MESSAGE_EVENTS = new Set(["message", "onMessage", "message.received"]);
const LOGOUT_EVENTS = new Set(["logout", "onLogout", "session.logout"]);

const RELINK_HINT = "Tautkan ulang di Admin → Pengaturan → Automation & Gateway → WA Gateway, langkah 2.";
const wibTime = (ms: unknown) =>
  typeof ms === "number"
    ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(ms) + " WIB"
    : "beberapa menit lalu";

/** Email first: when the gateway is the thing that broke, WhatsApp may not reach the owner (sendWA tries Fonnte). */
async function alertAdmin(subject: string, text: string) {
  const email = (await getConfig("automation_alert_email")) || process.env.EMAIL_FROM || "";
  const phone = getAdminPhone(await getSiteSettings());
  const results = await Promise.allSettled([
    email ? sendAdminAlertEmail(email, subject, text) : Promise.resolve(),
    phone ? sendWA(phone, `*${subject}*\n${text}`) : Promise.resolve(),
  ]);
  for (const r of results) if (r.status === "rejected") console.error("[WA Gateway Webhook] alert", r.reason);
}

function secretMatches(req: NextRequest, expected: string): boolean {
  const provided = req.headers.get("x-webhook-secret");
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Payload is either the message itself or `{ ctx, message }`. */
function extractMessage(payload: unknown): WaMessage | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const msg = p.message && typeof p.message === "object" ? p.message : p;
  return msg as WaMessage;
}

/** Phone chat id (`628…@c.us`). WhatsApp often sends `from` as a privacy `@lid`
 *  id; the real number is then in `sender.phoneNumber` / `sender.id`. */
function senderPhoneId(msg: WaMessage): string | null {
  const candidates = [msg.from, msg.sender?.phoneNumber, msg.sender?.id];
  return candidates.find((id): id is string => typeof id === "string" && id.endsWith("@c.us")) ?? null;
}

export async function POST(req: NextRequest) {
  let secret = await getConfig("wa_gateway_webhook_secret");
  if (!secret || !secretMatches(req, secret)) {
    // The secret may have just been changed in admin on another instance: re-read once, skipping the cache.
    clearConfigCache();
    secret = await getConfig("wa_gateway_webhook_secret");
  }
  if (!secret) {
    return NextResponse.json({ ok: false, error: "Gateway webhook not configured" }, { status: 503 });
  }
  if (!secretMatches(req, secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { event, payload } = (await req.json()) as Envelope;

    if (event && LOGOUT_EVENTS.has(event)) {
      console.error("[WA Gateway Webhook] Session logged out");
      await alertAdmin(
        "⚠️ WA Gateway logout",
        `Nomor WhatsApp gateway ter-logout, jadi automation berhenti mengirim dan membalas. ${RELINK_HINT}`,
      );
      return NextResponse.json({ ok: true, handled: "logout" });
    }
    if (event === "session.disconnected") {
      const since = wibTime((payload as { since?: unknown } | undefined)?.since);
      await alertAdmin(
        "⚠️ WA Gateway terputus",
        `Gateway tidak tersambung ke WhatsApp sejak ${since}. Pesan pembuka ditunda sampai tersambung lagi; balasan prospek belum terbaca. ` +
          `Cek status di Admin → Pengaturan → Automation & Gateway, atau jalankan "docker compose logs -f" di VPS.`,
      );
      return NextResponse.json({ ok: true, handled: "disconnected" });
    }
    if (event === "session.restored") {
      await alertAdmin("✅ WA Gateway tersambung lagi", `Sambungan pulih (putus sejak ${wibTime((payload as { since?: unknown } | undefined)?.since)}). Automation berjalan normal.`);
      return NextResponse.json({ ok: true, handled: "restored" });
    }

    // Typed by the owner on the gateway phone: log it on the lead and stop the AI for that lead.
    if (event === "message.sent") {
      const msg = extractMessage(payload);
      const text = typeof msg?.body === "string" ? msg.body.trim() : "";
      const to = typeof msg?.to === "string" && msg.to.endsWith("@c.us") ? msg.to : null;
      if (!text || !to) return NextResponse.json({ ok: true, ignored: "not_1to1_text" });
      after(async () => {
        try {
          for (const lead of await findLeadsBySender(to)) if (lead.outreachStage) await handleManualSend(lead.id, text);
        } catch (err) {
          console.error("[WA Gateway Webhook] manual send", err);
        }
      });
      return NextResponse.json({ ok: true, handled: "manual_send" });
    }

    if (!event || !MESSAGE_EVENTS.has(event)) {
      return NextResponse.json({ ok: true, ignored: event ?? "unknown" });
    }

    const msg = extractMessage(payload);
    const text = typeof msg?.body === "string" ? msg.body.trim() : "";
    const from = msg ? senderPhoneId(msg) : null;

    // Media (voice note, photo, …): the AI cannot read it, so a lead in conversation goes to the owner.
    if (msg && !msg.fromMe && !msg.isGroupMsg && msg.type && msg.type !== "chat" && from) {
      const kind = msg.type;
      after(async () => {
        try {
          const leads = await findLeadsBySender(from);
          const active = leads.find((l) => l.outreachStage === "OPENER_SENT" || l.outreachStage === "CONVERSING");
          if (active) await handleInboundMedia(active.id, kind, text);
        } catch (err) {
          console.error("[WA Gateway Webhook] media", err);
        }
      });
      return NextResponse.json({ ok: true, handled: "media" });
    }

    // Only 1:1 text with a resolvable phone number (a bare @lid can't be matched to a lead).
    if (!msg || msg.fromMe || msg.isGroupMsg || (msg.type && msg.type !== "chat") || !text || !from) {
      return NextResponse.json({ ok: true, ignored: "not_1to1_text" });
    }

    const result = await handleInboundText({ text, sender: from, deviceNumber: "", source: "wa_gateway", logTag: "WA Gateway Webhook" });

    // AI conversation: runs after the response so the gateway is not kept waiting.
    // Opt-outs were just applied above (doNotContact), and the handler re-checks it.
    after(async () => {
      try {
        const leads = await findLeadsBySender(from);
        const active = leads.find((l) => l.outreachStage === "OPENER_SENT" || l.outreachStage === "CONVERSING");
        if (active) await handleInboundReply(active.id, text);
      } catch (err) {
        console.error("[WA Gateway Webhook] AI reply", err);
      }
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error("[WA Gateway Webhook]", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
