"use client";

import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Form = Record<string, string>;
type SetForm = (updater: (f: Form) => Form) => void;

const inputCls =
  "bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-slate-900 text-sm";
const textareaCls = `w-full px-3 py-2 min-h-24 ${inputCls} border`;

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-slate-700 font-medium text-xs">{label}</Label>
      {children}
      {hint && <p className="text-xs text-slate-500 leading-relaxed">{hint}</p>}
    </div>
  );
}

function CopyLine({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
      <code className="flex-1 break-all text-xs text-slate-800">{text}</code>
      <button
        type="button"
        onClick={() => void navigator.clipboard.writeText(text)}
        className="shrink-0 rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
        aria-label="Salin"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

type Status = {
  provider: string;
  gateway: { configured: boolean; reachable: boolean; authOk?: boolean; connected?: boolean };
  configured: { gemini: boolean; places: boolean };
  stages: Record<string, number>;
  sentToday: number;
  ready: { id: string; businessName: string; whatsapp: string; outreachNote: string | null }[];
  queue: { id: string; businessName: string; whatsapp: string; outreachFacts: { category?: string; address?: string; rating?: number | null; ratingCount?: number | null } | null }[];
};

const STAGE_LABEL: Record<string, string> = {
  QUEUED: "Antre",
  OPENER_SENT: "Pembuka terkirim",
  CONVERSING: "Percakapan",
  READY: "Siap dikerjakan",
  STOPPED: "Berhenti",
};

function Badge({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${ok ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
      {children}
    </span>
  );
}

export function AutomationControl({ form, set, hasChanges }: { form: Form; set: (k: string) => (e: ChangeEvent<HTMLSelectElement>) => void; hasChanges: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/automation");
    if (res.ok) setStatus((await res.json()) as Status);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch of server status
    void load();
  }, [load]);

  const run = async (action: string, leadId?: string) => {
    setBusy(leadId ?? action);
    setMessage("");
    const res = await fetch("/api/admin/automation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, leadId }),
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string; result?: unknown; error?: string };
    setMessage(data.message ?? (data.result ? JSON.stringify(data.result) : (data.error ?? "Gagal")));
    setBusy(null);
    void load();
  };

  const actions: [string, string][] = [
    ["test_wa", "Tes kirim WA ke saya"],
    ["test_gemini", "Tes Gemini"],
    ["run_scout", "Cari lead sekarang"],
    ["run_send", "Kirim 1 pesan sekarang"],
  ];

  return (
    <div className="space-y-5">
      <Field
        label="Status automation"
        hint="Saklar utama. Nonaktif = tidak ada pencarian, pengiriman, maupun balasan AI. Pesan masuk tetap diproses untuk opt-out."
      >
        <select
          value={form.automation_enabled === "true" ? "true" : "false"}
          onChange={set("automation_enabled")}
          className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900"
        >
          <option value="false">Nonaktif</option>
          <option value="true">Aktif — kirim & balas otomatis</option>
        </select>
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        {status ? (
          <>
            <Badge ok={status.gateway.configured && status.gateway.reachable && !!status.gateway.connected}>
              {!status.gateway.configured ? "Gateway belum diisi" : !status.gateway.reachable ? "Gateway tidak terjangkau" : status.gateway.authOk === false ? "API key gateway salah" : status.gateway.connected ? "WhatsApp tertaut" : "WhatsApp belum tertaut"}
            </Badge>
            <Badge ok={status.provider === "gateway"}>Pengirim: {status.provider === "gateway" ? "Gateway" : "Fonnte"}</Badge>
            <Badge ok={status.configured.gemini}>Gemini {status.configured.gemini ? "siap" : "belum diisi"}</Badge>
            <Badge ok={status.configured.places}>Google Places {status.configured.places ? "siap" : "belum diisi"}</Badge>
          </>
        ) : (
          <span className="text-xs text-slate-500">Memuat status…</span>
        )}
        <button type="button" onClick={() => void load()} className="ml-auto text-slate-500 hover:text-slate-800" aria-label="Muat ulang status">
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>


      {status && (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Object.entries(STAGE_LABEL).map(([k, label]) => (
            <div key={k} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xl font-bold text-slate-900">{status.stages[k] ?? 0}</div>
              <div className="text-xs text-slate-500">{label}</div>
            </div>
          ))}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-xl font-bold text-slate-900">{status.sentToday}</div>
            <div className="text-xs text-slate-500">Terkirim hari ini</div>
          </div>
        </div>
      )}

      {status && status.ready.length > 0 && (
        <div className="space-y-2">
          <Label className="text-slate-700 font-medium text-xs">Lead siap dikerjakan (terbaru)</Label>
          {status.ready.map((l) => (
            <div key={l.id} className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm">
              <b className="text-slate-900">{l.businessName}</b> <span className="text-slate-600">· {l.whatsapp}</span>
              {l.outreachNote && <p className="mt-0.5 text-slate-600">{l.outreachNote}</p>}
            </div>
          ))}
        </div>
      )}

      {status && status.queue.length > 0 && (
        <div className="space-y-2">
          <Label className="text-slate-700 font-medium text-xs">
            Antrean berikutnya ({status.queue.length} teratas dari {status.stages.QUEUED ?? 0}, urutan kirim dari atas)
          </Label>
          {status.queue.map((l) => (
            <div key={l.id} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
              <div className="min-w-0 flex-1">
                <b className="text-slate-900">{l.businessName}</b> <span className="text-slate-600">· {l.whatsapp}</span>
                <p className="truncate text-xs text-slate-500">
                  {[l.outreachFacts?.category, l.outreachFacts?.rating ? `★ ${l.outreachFacts.rating} (${l.outreachFacts.ratingCount ?? 0})` : null, l.outreachFacts?.address].filter(Boolean).join(" · ")}
                </p>
              </div>
              <Button type="button" variant="outline" disabled={!!busy} onClick={() => void run("skip_lead", l.id)} className="h-8 shrink-0 rounded-lg border-slate-200 text-xs">
                {busy === l.id && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />}
                Lewati
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2 border-t border-slate-100 pt-4">
        <div className="flex flex-wrap gap-2">
          {actions.map(([action, label]) => (
            <Button key={action} type="button" variant="outline" disabled={!!busy || hasChanges} onClick={() => void run(action)} className="h-9 rounded-xl border-slate-200 text-xs">
              {busy === action && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {label}
            </Button>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          {hasChanges ? "Simpan perubahan dulu — tombol tes memakai pengaturan yang sudah tersimpan." : "“Cari lead” memakai kuota Google Places. “Kirim 1 pesan” tetap mengikuti jam kirim, jeda, dan batas harian."}
        </p>
        {message && <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs break-all text-slate-700">{message}</p>}
      </div>
    </div>
  );
}

function randomSecret() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

type GatewayStatus = {
  configured: boolean;
  reachable: boolean;
  authOk?: boolean;
  legacy?: boolean;
  connected?: boolean;
  number?: string | null;
  waitingForQr?: boolean;
  qr?: string | null;
  pairingCode?: string | null;
  webhook?: { url: string | null; hasSecret: boolean; last: { ok: boolean; status: number | null; error: string | null; at: number } | null };
  today?: { sent: number; received: number };
  lastInboundAt?: number | null;
};

function ago(ms: number) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "baru saja";
  if (s < 3600) return `${Math.round(s / 60)} menit lalu`;
  if (s < 86_400) return `${Math.round(s / 3600)} jam lalu`;
  return `${Math.round(s / 86_400)} hari lalu`;
}

type StepState = "done" | "todo" | "locked";

function Step({ n, title, state, children }: { n: number; title: string; state: StepState; children: ReactNode }) {
  const badge =
    state === "done" ? "bg-emerald-600 text-white" : state === "todo" ? "bg-[#1E242E] text-white" : "bg-slate-200 text-slate-500";
  return (
    <div className={`rounded-2xl border p-4 sm:p-5 ${state === "locked" ? "border-slate-200 bg-slate-50/60" : "border-slate-200 bg-white"}`}>
      <div className="flex items-center gap-3">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${badge}`} aria-hidden>
          {state === "done" ? "✓" : n}
        </span>
        <h3 className={`text-sm font-semibold ${state === "locked" ? "text-slate-400" : "text-slate-900"}`}>{title}</h3>
        <span className="sr-only">{state === "done" ? "selesai" : state === "todo" ? "perlu tindakan" : "menunggu langkah sebelumnya"}</span>
      </div>
      {state !== "locked" && <div className="mt-4 space-y-4 sm:pl-10">{children}</div>}
    </div>
  );
}

function Note({ tone, children }: { tone: "ok" | "warn" | "error" | "info"; children: ReactNode }) {
  const cls = {
    ok: "border-emerald-200 bg-emerald-50 text-emerald-800",
    warn: "border-amber-200 bg-amber-50 text-amber-800",
    error: "border-rose-200 bg-rose-50 text-rose-800",
    info: "border-slate-200 bg-slate-50 text-slate-700",
  }[tone];
  return <p role={tone === "error" ? "alert" : undefined} className={`rounded-xl border px-3 py-2 text-sm ${cls}`}>{children}</p>;
}

export function WaGatewayPanel({
  form,
  set,
  setForm,
  hasChanges,
  applySaved,
}: {
  form: Form;
  set: (k: string) => (e: ChangeEvent<HTMLInputElement>) => void;
  setForm: SetForm;
  hasChanges: boolean;
  applySaved: (values: Record<string, string>) => void;
}) {
  const [gw, setGw] = useState<GatewayStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ step: number; tone: "ok" | "error"; text: string } | null>(null);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const webhookUrl = `${origin}/api/webhooks/wa-gateway`;

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/automation");
    if (res.ok) setGw(((await res.json()) as { gateway: GatewayStatus }).gateway);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch of gateway status
    void load();
  }, [load]);

  const linked = !!gw?.connected;
  const reachableOk = !!gw?.reachable && gw.authOk === true;
  // While waiting for a scan the QR rotates about every 20 s, so keep it fresh.
  useEffect(() => {
    if (!reachableOk || linked || gw?.legacy) return;
    const id = setInterval(() => void load(), 4000);
    return () => clearInterval(id);
  }, [reachableOk, linked, gw?.legacy, load]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a code is useless once linked
    if (linked) setCode(null);
  }, [linked]);

  const act = async (step: number, action: string, extra?: Record<string, string>) => {
    setBusy(action);
    setMsg(null);
    const res = await fetch("/api/admin/automation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; pairingCode?: string; settings?: Record<string, string> };
    if (data.settings) applySaved(data.settings);
    if (data.pairingCode) setCode(data.pairingCode);
    setMsg({ step, tone: data.ok ? "ok" : "error", text: data.message ?? "Gagal" });
    setBusy(null);
    void load();
  };

  const step1: StepState = reachableOk ? "done" : "todo";
  const step2: StepState = !reachableOk ? "locked" : linked ? "done" : "todo";
  const webhookOk = !!gw?.webhook && gw.webhook.url === webhookUrl && gw.webhook.hasSecret && gw.webhook.last?.ok !== false;
  const step3: StepState = !reachableOk ? "locked" : webhookOk ? "done" : "todo";
  const stepMsg = (n: number) => msg?.step === n && <Note tone={msg.tone}>{msg.text}</Note>;
  const btn = "h-9 rounded-xl border-slate-200 text-xs";
  const lockedByEdits = hasChanges ? "Simpan perubahan dulu (tombol Simpan di bawah)." : null;

  return (
    <div className="space-y-3">
      <Step n={1} title="Hubungkan MFWEB ke gateway di VPS" state={step1}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="URL Gateway">
            <Input value={form.wa_gateway_url ?? ""} onChange={set("wa_gateway_url")} placeholder="https://wa.maffisorp.id" className={inputCls} />
          </Field>
          <Field label="API Key Gateway" hint={<>Nilai <code>WA_API_KEY</code> di <code>/opt/wa-gateway/.env</code> (VPS). Bukan key Google.</>}>
            <Input type="password" autoComplete="off" value={form.wa_gateway_api_key ?? ""} onChange={set("wa_gateway_api_key")} className={inputCls} />
          </Field>
        </div>
        {!gw ? (
          <Note tone="info">Memeriksa koneksi…</Note>
        ) : !gw.configured ? (
          <Note tone="info">Isi URL dan API key, lalu klik Simpan di bawah.</Note>
        ) : !gw.reachable ? (
          <Note tone="error">Gateway tidak bisa dihubungi. Periksa URL, atau pastikan gateway di VPS menyala.</Note>
        ) : gw.authOk === false ? (
          <Note tone="error">API key salah. Salin ulang nilai WA_API_KEY dari VPS.</Note>
        ) : (
          <Note tone="ok">Terhubung ke gateway.</Note>
        )}
        {lockedByEdits && <Note tone="warn">{lockedByEdits}</Note>}
        <Button type="button" variant="outline" onClick={() => void load()} className={btn}>
          <RefreshCw className="mr-2 h-3.5 w-3.5" /> Cek ulang
        </Button>
      </Step>

      <Step n={2} title="Tautkan nomor WhatsApp bisnis" state={step2}>
        {gw?.legacy ? (
          <Note tone="warn">Versi gateway di VPS belum mendukung penautan dari sini. Perbarui gateway terlebih dahulu.</Note>
        ) : linked ? (
          <>
            <Note tone="ok">
              Tertaut ke <b>+{gw?.number}</b>. Hari ini {gw?.today?.sent ?? 0} terkirim, {gw?.today?.received ?? 0} diterima.
            </Note>
            <Button
              type="button"
              variant="outline"
              disabled={!!busy}
              onClick={() => {
                if (window.confirm(`Putuskan +${gw?.number}? Automation berhenti mengirim sampai nomor ditautkan lagi dari HP.`)) void act(2, "gw_logout");
              }}
              className={`${btn} text-rose-700 hover:bg-rose-50`}
            >
              {busy === "gw_logout" && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              Putuskan / ganti nomor
            </Button>
          </>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-800">Cara 1: pindai QR</p>
              {gw?.qr ? (
                // eslint-disable-next-line @next/next/no-img-element -- data URL from the gateway, not an optimizable asset
                <img src={gw.qr} alt="Kode QR untuk menautkan WhatsApp" width={208} height={208} className="rounded-xl border border-slate-200 bg-white p-2" />
              ) : (
                <div className="flex h-52 w-52 items-center justify-center rounded-xl border border-dashed border-slate-300 text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Menyiapkan QR…
                </div>
              )}
              <ol className="list-decimal space-y-0.5 pl-4 text-xs text-slate-600">
                <li>Buka WhatsApp di HP nomor bisnis.</li>
                <li>Menu ⋮ / Setelan → Perangkat tertaut → Tautkan perangkat.</li>
                <li>Arahkan kamera ke QR ini. QR diperbarui otomatis.</li>
              </ol>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-800">Cara 2: pakai kode (tanpa kamera)</p>
              <Field label="Nomor WhatsApp yang akan ditautkan">
                <div className="flex gap-2">
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="08xxxxxxxxxx" className={inputCls} />
                  <Button type="button" variant="outline" disabled={!!busy || phone.replace(/\D/g, "").length < 10} onClick={() => void act(2, "gw_pair", { phone })} className={`${btn} shrink-0`}>
                    {busy === "gw_pair" && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                    Minta kode
                  </Button>
                </div>
              </Field>
              {(code ?? gw?.pairingCode) && (
                <div className="rounded-xl border border-slate-300 bg-slate-50 p-3">
                  <p className="font-mono text-2xl font-bold tracking-[0.3em] text-slate-900">{code ?? gw?.pairingCode}</p>
                  <p className="mt-1 text-xs text-slate-600">
                    Di HP: Perangkat tertaut → Tautkan perangkat → <b>Tautkan dengan nomor telepon</b>, lalu ketik kode ini.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
        {stepMsg(2)}
      </Step>

      <Step n={3} title="Terima balasan dari calon klien" state={step3}>
        <p className="text-sm text-slate-600">
          Gateway meneruskan pesan masuk ke MFWEB supaya AI bisa membalas. Kunci rahasianya dibuat dan dipasang otomatis.
        </p>
        {gw?.legacy ? (
          <Note tone="warn">Perbarui gateway di VPS untuk menyambungkan dari sini.</Note>
        ) : webhookOk ? (
          <Note tone="ok">
            Tersambung.{" "}
            {gw?.webhook?.last ? `Pengiriman terakhir berhasil ${ago(gw.webhook.last.at)}.` : "Belum ada pesan masuk sejak gateway dinyalakan."}
            {gw?.lastInboundAt ? ` Pesan masuk terakhir ${ago(gw.lastInboundAt)}.` : ""}
          </Note>
        ) : gw?.webhook?.last && !gw.webhook.last.ok && gw.webhook.url === webhookUrl ? (
          <Note tone="error">
            Pengiriman terakhir gagal ({gw.webhook.last.error}) {ago(gw.webhook.last.at)}. Klik Sambungkan ulang.
          </Note>
        ) : (
          <Note tone="warn">Belum tersambung. Tanpa ini, balasan calon klien tidak sampai ke MFWEB.</Note>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!!busy || hasChanges} onClick={() => void act(3, "gw_setup_webhook", { webhookUrl })} className="h-9 rounded-xl bg-[#1E242E] text-xs text-white hover:bg-slate-800">
            {busy === "gw_setup_webhook" && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
            {webhookOk ? "Sambungkan ulang" : "Sambungkan otomatis"}
          </Button>
          <Button type="button" variant="outline" disabled={!!busy} onClick={() => void act(3, "gw_test_webhook")} className={btn}>
            {busy === "gw_test_webhook" && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
            Tes
          </Button>
        </div>
        {stepMsg(3)}
        <details className="text-xs text-slate-500">
          <summary className="cursor-pointer select-none">Detail teknis</summary>
          <div className="mt-2 space-y-2">
            <p>URL tujuan:</p>
            <CopyLine text={webhookUrl} />
            <p>Secret: {form.wa_gateway_webhook_secret ? "tersimpan" : "belum ada"} (diatur oleh tombol Sambungkan, tidak perlu disalin ke VPS).</p>
          </div>
        </details>
      </Step>

      <Step n={4} title="Pakai gateway untuk mengirim" state={reachableOk ? (form.wa_provider === "gateway" ? "done" : "todo") : "locked"}>
        <Field label="Pengirim WhatsApp" hint="Automation memakai nomor yang dipilih di sini. Jika gateway gagal, pesan otomatis jatuh ke Fonnte sebagai cadangan.">
          <select
            value={form.wa_provider === "gateway" ? "gateway" : ""}
            onChange={(e) => setForm((f) => ({ ...f, wa_provider: e.target.value }))}
            className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900"
          >
            <option value="">Fonnte</option>
            <option value="gateway">Gateway sendiri (nomor di langkah 2)</option>
          </select>
        </Field>
        {form.wa_provider === "gateway" && !linked && <Note tone="warn">Nomor belum tertaut, jadi pesan akan terkirim lewat Fonnte.</Note>}
      </Step>
    </div>
  );
}

export function LeadTargetPanel({ form, set, setText }: { form: Form; set: (k: string) => (e: ChangeEvent<HTMLInputElement>) => void; setText: (k: string) => (e: ChangeEvent<HTMLTextAreaElement>) => void }) {
  return (
    <div className="space-y-5">
      <Field label="Target pencarian" hint="Satu baris per target, format: kata kunci | kota. Dicari berurutan sampai antrean cukup untuk batas harian, maksimal 8 pencarian per hari. Kosong = klinik | Karawang.">
        <textarea value={form.automation_targets ?? ""} onChange={setText("automation_targets")} placeholder={"klinik | Karawang\nklinik gigi | Bekasi"} className={textareaCls} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Batas pesan pembuka per hari" hint="Naikkan bertahap: 5 minggu pertama, lalu 10, lalu 15, supaya nomor tidak dianggap spam.">
          <Input type="number" min={1} max={100} value={form.automation_daily_cap ?? ""} onChange={set("automation_daily_cap")} placeholder="10" className={inputCls} />
        </Field>
        <Field label="Google Places API Key" hint="Dipakai Lead Finder admin, portal, MCP, dan automation. Kosong = env GOOGLE_PLACES_API_KEY.">
          <Input type="password" autoComplete="off" value={form.google_places_api_key ?? ""} onChange={set("google_places_api_key")} className={inputCls} />
        </Field>
      </div>
    </div>
  );
}

export function AutomationAiPanel({ form, set, setText }: { form: Form; set: (k: string) => (e: ChangeEvent<HTMLInputElement>) => void; setText: (k: string) => (e: ChangeEvent<HTMLTextAreaElement>) => void }) {
  return (
    <div className="space-y-5">
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Gemini API Key" hint="Gratis dari Google AI Studio. Kosong = env GEMINI_API_KEY.">
        <Input type="password" autoComplete="off" value={form.gemini_api_key ?? ""} onChange={set("gemini_api_key")} className={inputCls} />
      </Field>
      <Field label="Model Gemini" hint="Kosong = gemini-3.5-flash-lite. Ganti jika Google mengubah nama model.">
        <Input value={form.automation_gemini_model ?? ""} onChange={set("automation_gemini_model")} placeholder="gemini-3.5-flash-lite" className={inputCls} />
      </Field>
    </div>
      <Field
        label="Pengetahuan bisnis untuk AI"
        hint={`Satu-satunya sumber informasi AI saat membalas calon klien (selain daftar harga). Tulis layanan, alur kerja, estimasi waktu, contoh portofolio beserta tautan yang boleh dibagikan, FAQ, dan hal yang tidak boleh dijanjikan. Hal di luar teks ini akan dijawab "saya konfirmasi ke tim" dan Anda dikabari. ${(form.automation_knowledge ?? "").length}/6000 karakter.`}
      >
        <textarea
          value={form.automation_knowledge ?? ""}
          onChange={setText("automation_knowledge")}
          maxLength={6000}
          placeholder={"Layanan: landing page, company profile, toko online, web app, SEO, voice over iklan.\nAlur: konsultasi gratis → penawaran → DP → desain → revisi → live.\nEstimasi: landing page 3-5 hari kerja, company profile 1-2 minggu.\nContoh hasil: https://mfweb.maffisorp.id/portfolio\nJangan dijanjikan: diskon di luar harga resmi, tanggal selesai pasti."}
          className={`${textareaCls} min-h-48`}
        />
      </Field>
    </div>
  );
}

export function AutomationCronPanel({ form, set, setForm }: { form: Form; set: (k: string) => (e: ChangeEvent<HTMLInputElement>) => void; setForm: SetForm }) {
  const origin = typeof window === "undefined" ? "https://domain-anda" : window.location.origin;
  return (
    <div className="space-y-5">
      <Field label="Secret Cron" hint="Kunci yang dipakai cron VPS untuk memanggil endpoint automation. Kosong = env CRON_SECRET di Vercel.">
        <div className="flex gap-2">
          <Input type="password" autoComplete="off" value={form.cron_secret ?? ""} onChange={set("cron_secret")} className={inputCls} />
          <Button type="button" variant="outline" onClick={() => setForm((f) => ({ ...f, cron_secret: randomSecret() }))} className="h-10 shrink-0 rounded-xl border-slate-200 text-xs">
            Buat baru
          </Button>
        </div>
      </Field>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          Vercel gratis tidak punya cron per-menit, jadi pemicunya dipasang sekali di VPS (<code>crontab -e</code>). Ganti <code>SECRET</code> dengan isi kolom di atas.
        </p>
        <CopyLine text={`*/5 * * * * curl -s -H "Authorization: Bearer SECRET" ${origin}/api/cron/outreach-send`} />
        <CopyLine text={`0 1 * * * curl -s -H "Authorization: Bearer SECRET" ${origin}/api/cron/outreach-scout`} />
      </div>
    </div>
  );
}

export function McpPanel({ form, set }: { form: Form; set: (k: string) => (e: ChangeEvent<HTMLInputElement>) => void }) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <div className="space-y-5">
      <Field label="MCP API Key" hint="Dipakai Claude untuk memanggil Lead Finder lewat konektor. Kosong = env MCP_API_KEY; jika dua-duanya kosong endpoint nonaktif.">
        <div className="flex gap-2">
          <Input type="password" autoComplete="off" value={form.mcp_api_key ?? ""} onChange={set("mcp_api_key")} className={inputCls} />
        </div>
      </Field>
      <Field label="URL konektor MCP">
        <CopyLine text={`${origin}/api/mcp`} />
      </Field>
    </div>
  );
}

export function AdminWhatsAppPanel({ form, set, hasChanges }: { form: Form; set: (k: string) => (e: ChangeEvent<HTMLInputElement>) => void; hasChanges: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const test = async () => {
    setBusy(true);
    setResult(null);
    const res = await fetch("/api/admin/automation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "test_wa" }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
    setResult({ ok: Boolean(data.ok), message: data.message ?? data.error ?? "Gagal" });
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      <Field
        label="Nomor WhatsApp admin"
        hint={
          <>
            Nomor pribadi Anda yang menerima laporan: <b>✅ Lead siap dikerjakan</b>, <b>⚠️ Perlu ditangani manual</b>, peringatan gateway,
            dan notifikasi sistem lain (pembayaran, tiket, form kontak). Harus beda dari nomor yang tertaut di gateway. Kosong = env
            ADMIN_WHATSAPP_NUMBER.
          </>
        }
      >
        <Input
          inputMode="tel"
          autoComplete="off"
          value={form.wa_notify_admin_phone ?? ""}
          onChange={set("wa_notify_admin_phone")}
          placeholder="628123456789"
          className={`${inputCls} font-mono`}
        />
      </Field>
      <Field
        label="Email peringatan"
        hint="Saat WhatsApp gateway putus, laporan lewat WA bisa ikut gagal, jadi peringatannya juga dikirim ke email ini. Kosong = env ADMIN_EMAIL, lalu EMAIL_FROM."
      >
        <Input
          type="email"
          autoComplete="off"
          value={form.automation_alert_email ?? ""}
          onChange={set("automation_alert_email")}
          placeholder="nama@domain.com"
          className={inputCls}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={busy || hasChanges} onClick={() => void test()} className="rounded-xl border-slate-200 text-xs">
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Kirim pesan tes ke nomor admin
        </Button>
        {hasChanges && <span className="text-xs text-slate-500">Simpan perubahan dulu sebelum tes.</span>}
      </div>
      {result && <Note tone={result.ok ? "ok" : "error"}>{result.message}</Note>}
    </div>
  );
}
