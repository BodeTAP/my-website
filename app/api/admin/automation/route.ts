import { randomBytes } from "node:crypto";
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
import { clearConfigCache } from "@/lib/runtimeConfig";

export const maxDuration = 60; // run_scout does several searches

/** Call the WA gateway's admin API. The API key stays on the server. */
async function gateway(path: string, init?: { method?: string; body?: unknown }) {
  const [url, key] = await Promise.all([getConfig("wa_gateway_url"), getConfig("wa_gateway_api_key")]);
  if (!url || !key) return { status: 0, data: { error: "URL atau API key gateway belum tersimpan." } as Record<string, unknown> };
  const res = await fetch(`${url}${path}`, {
    method: init?.method ?? "GET",
    headers: { "Content-Type": "application/json", "X-API-Key": key },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

const gatewayError = (status: number, data: Record<string, unknown>) =>
  status === 401 ? "API key gateway salah (lihat WA_API_KEY di VPS)." : String(data.error ?? `Gateway menjawab ${status}`);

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

  let gatewayState: Record<string, unknown> = { configured: !!(url && apiKey), reachable: false };
  if (url && apiKey) {
    try {
      const { status, data } = await gateway("/status");
      if (status === 401) gatewayState = { configured: true, reachable: true, authOk: false };
      else if (status === 200) gatewayState = { configured: true, reachable: true, authOk: true, ...data };
      else {
        // Older gateway without /status: fall back to the public health check.
        const h = (await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) })).json()) as { connected?: boolean };
        gatewayState = { configured: true, reachable: true, authOk: true, connected: !!h.connected, legacy: true };
      }
    } catch {
      gatewayState = { configured: true, reachable: false };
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
    gateway: gatewayState,
    configured: { gemini: !!gemini, places: !!places },
    stages: Object.fromEntries(stages.map((s) => [s.outreachStage, s._count])),
    sentToday,
    ready,
    queue,
  });
}

const actionSchema = z.object({
  action: z.enum([
    "test_wa", "test_gemini", "run_scout", "run_send", "skip_lead",
    "gw_pair", "gw_logout", "gw_setup_webhook", "gw_test_webhook",
  ]),
  leadId: z.string().min(1).optional(),
  phone: z.string().max(30).optional(),
  webhookUrl: z.string().max(300).optional(),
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
        if (!phone) return NextResponse.json({ ok: false, message: "Nomor WhatsApp admin belum diisi (bagian WhatsApp Admin di tab ini)." });
        const text = "✅ Tes dari MFWEB: koneksi WhatsApp berfungsi.";
        // With the gateway selected, test it alone: sendWA would silently fall back to Fonnte and hide the problem.
        if ((await getConfig("wa_provider")) === "gateway") {
          try {
            const { data: gw } = await gateway("/status");
            if (typeof gw.number === "string" && gw.number === normalizePhone(phone)) {
              return NextResponse.json({
                ok: false,
                message: "Nomor admin sama dengan nomor gateway. Laporan akan terkirim ke diri sendiri tanpa notifikasi. Isi dengan nomor WhatsApp pribadi lain.",
              });
            }
            const { status, data } = await gateway("/api/sendText", {
              method: "POST",
              body: { to: `${normalizePhone(phone)}@c.us`, content: text },
            });
            if (status === 200 && data.success) return NextResponse.json({ ok: true, message: `Terkirim lewat Gateway ke ${phone}.` });
            const hint = status === 503 ? " WhatsApp belum tertaut di gateway." : "";
            return NextResponse.json({ ok: false, message: `${gatewayError(status, data)}${hint}` });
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
      case "gw_pair": {
        const { status, data } = await gateway("/pair", { method: "POST", body: { phone: parsed.data.phone ?? "" } });
        if (status !== 200) return NextResponse.json({ ok: false, message: gatewayError(status, data) });
        return NextResponse.json({ ok: true, pairingCode: data.pairingCode, message: "Kode dibuat. Ketik di HP dalam 1 menit." });
      }
      case "gw_logout": {
        const { status, data } = await gateway("/logout", { method: "POST" });
        if (status !== 200) return NextResponse.json({ ok: false, message: gatewayError(status, data) });
        return NextResponse.json({ ok: true, message: "Nomor diputuskan. QR baru akan muncul dalam beberapa detik." });
      }
      case "gw_setup_webhook": {
        // Only our own endpoint may be registered, so a tampered request can't redirect inbound messages.
        let target: URL;
        try {
          target = new URL(parsed.data.webhookUrl ?? "");
        } catch {
          return NextResponse.json({ ok: false, message: "URL webhook tidak valid." });
        }
        if (target.protocol !== "https:" || target.pathname !== "/api/webhooks/wa-gateway") {
          return NextResponse.json({ ok: false, message: "URL webhook harus https dan berakhir /api/webhooks/wa-gateway." });
        }
        const existing = await getConfig("wa_gateway_webhook_secret");
        const secret = existing.length >= 16 ? existing : randomBytes(24).toString("hex");
        // Gateway first: if it rejects, nothing changes on either side.
        const pushed = await gateway("/config", { method: "POST", body: { webhookUrl: target.toString(), webhookSecret: secret } });
        if (pushed.status !== 200) return NextResponse.json({ ok: false, message: gatewayError(pushed.status, pushed.data) });
        await prisma.siteSetting.upsert({
          where: { key: "wa_gateway_webhook_secret" },
          create: { key: "wa_gateway_webhook_secret", value: secret },
          update: { value: secret },
        });
        clearConfigCache();
        const test = await gateway("/webhook/test", { method: "POST" });
        const delivered = test.status === 200 && test.data.ok === true;
        return NextResponse.json({
          ok: delivered,
          settings: { wa_gateway_webhook_secret: secret },
          message: delivered
            ? "Webhook tersambung: pesan masuk akan diteruskan ke MFWEB."
            : `Konfigurasi terkirim, tapi tes gagal (${String(test.data.error ?? test.status)}). Jika baru saja mengganti secret, tunggu 30 detik lalu klik Tes.`,
        });
      }
      case "gw_test_webhook": {
        const { status, data } = await gateway("/webhook/test", { method: "POST" });
        if (status !== 200) return NextResponse.json({ ok: false, message: gatewayError(status, data) });
        const hint = data.status === 401 ? " Secret tidak cocok: klik Sambungkan ulang." : "";
        return NextResponse.json({
          ok: data.ok === true,
          message: data.ok ? "Webhook berfungsi (MFWEB menjawab 200)." : `Webhook gagal: ${String(data.error)}.${hint}`,
        });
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
