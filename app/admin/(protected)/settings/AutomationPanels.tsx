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
  gateway: { configured: boolean; reachable: boolean; connected?: boolean; waitingForQr?: boolean; pairingCode?: string | null };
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
              {!status.gateway.configured ? "Gateway belum diisi" : !status.gateway.reachable ? "Gateway tidak terjangkau" : status.gateway.connected ? "Gateway terhubung" : "Gateway belum login WA"}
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

      {status?.gateway.pairingCode && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          Kode pairing WhatsApp: <b className="tracking-widest">{status.gateway.pairingCode}</b> — WhatsApp → Perangkat tertaut → Tautkan dengan nomor telepon.
        </p>
      )}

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

export function WaGatewayPanel({ form, set, setForm }: { form: Form; set: (k: string) => (e: ChangeEvent<HTMLInputElement>) => void; setForm: SetForm }) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <div className="space-y-5">
      <Field label="Pengirim WhatsApp" hint="Gateway = nomor MFWEB sendiri di VPS (dipakai automation). Fonnte tetap jadi cadangan otomatis jika gateway gagal.">
        <select
          value={form.wa_provider === "gateway" ? "gateway" : ""}
          onChange={(e) => setForm((f) => ({ ...f, wa_provider: e.target.value }))}
          className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900"
        >
          <option value="">Fonnte (default)</option>
          <option value="gateway">Gateway sendiri (VPS)</option>
        </select>
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="URL Gateway" hint="Kosong = pakai env WA_GATEWAY_URL di Vercel.">
          <Input value={form.wa_gateway_url ?? ""} onChange={set("wa_gateway_url")} placeholder="https://wa.maffisorp.id" className={inputCls} />
        </Field>
        <Field label="API Key Gateway">
          <Input type="password" autoComplete="off" value={form.wa_gateway_api_key ?? ""} onChange={set("wa_gateway_api_key")} className={inputCls} />
        </Field>
      </div>
      <Field label="Webhook Secret" hint="Harus sama dengan nilai di .env gateway di VPS. Jika belum ada, buat baru lalu salin ke VPS.">
        <div className="flex gap-2">
          <Input type="password" autoComplete="off" value={form.wa_gateway_webhook_secret ?? ""} onChange={set("wa_gateway_webhook_secret")} className={inputCls} />
          <Button type="button" variant="outline" onClick={() => setForm((f) => ({ ...f, wa_gateway_webhook_secret: randomSecret() }))} className="h-10 shrink-0 rounded-xl border-slate-200 text-xs">
            Buat baru
          </Button>
        </div>
      </Field>
      <Field label="URL Webhook untuk gateway (WEBHOOK_URL di VPS)">
        <CopyLine text={`${origin}/api/webhooks/wa-gateway`} />
      </Field>
    </div>
  );
}

export function LeadTargetPanel({ form, set, setText }: { form: Form; set: (k: string) => (e: ChangeEvent<HTMLInputElement>) => void; setText: (k: string) => (e: ChangeEvent<HTMLTextAreaElement>) => void }) {
  return (
    <div className="space-y-5">
      <Field label="Target pencarian" hint="Satu baris per target, format: kata kunci | kota. Dipakai bergantian per hari. Kosong = klinik | Karawang.">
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
          placeholder={"Layanan: landing page, company profile, toko online, web app, SEO, voice over iklan.\nAlur: konsultasi gratis → penawaran → DP → desain → revisi → live.\nEstimasi: landing page 3-5 hari kerja, company profile 1-2 minggu.\nContoh hasil: https://mfweb.maffisorp.id/portofolio\nJangan dijanjikan: diskon di luar harga resmi, tanggal selesai pasti."}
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
