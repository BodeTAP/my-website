/** Pure rules for the outreach automation (no I/O) so they are unit-testable. */

export const PACKAGES = {
  landing: { label: "Landing page", price: "Rp800 ribu" },
  company_profile: { label: "Company profile", price: "Rp1,5-3,5 juta" },
  toko_online: { label: "Toko online", price: "Rp5,4 juta" },
  web_app: { label: "Web app / sistem", price: "mulai Rp5 juta" },
  seo: { label: "SEO", price: "mulai Rp500 ribu" },
  voice_over: { label: "Voice over iklan", price: "Rp100 ribu per 30 detik" },
} as const;
export type PackageKey = keyof typeof PACKAGES;

/** The only prices the AI may quote. Anything else is rejected by `lintReply`. */
export const PRICE_TEXT = Object.values(PACKAGES)
  .map((p) => `${p.label}: ${p.price}`)
  .join("; ");

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Wall-clock parts in WIB (UTC+7, no DST). */
export function wibParts(now = new Date()) {
  const d = new Date(now.getTime() + WIB_OFFSET_MS);
  return { hour: d.getUTCHours(), day: d.getUTCDay() };
}

/** Indonesian time-of-day greeting for the current WIB hour. */
export function wibGreeting(now = new Date()): string {
  const { hour } = wibParts(now);
  if (hour < 11) return "Selamat pagi";
  if (hour < 15) return "Selamat siang";
  if (hour < 18) return "Selamat sore";
  return "Selamat malam";
}

/** The model sometimes picks the wrong "Selamat …"; force the one that matches the clock. */
export function fixGreeting(text: string, now = new Date()): string {
  return text.replace(/\bselamat (pagi|siang|sore|malam)\b/i, wibGreeting(now));
}

export function startOfWibDay(now = new Date()): Date {
  const d = new Date(now.getTime() + WIB_OFFSET_MS);
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - WIB_OFFSET_MS);
}

/** WIB calendar date, e.g. "2026-12-31". */
export function wibDay(now = new Date()): string {
  return new Date(now.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

/** Mon–Sat, 09:00–16:59 WIB. */
export function isSendWindow(now = new Date()): boolean {
  const { hour, day } = wibParts(now);
  return day !== 0 && hour >= 9 && hour < 17;
}

const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const hasUrl = (s: string) => /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|id|co|net|org|link)\b/i.test(s);

/** Returns null when the opener is acceptable, otherwise the reason it is not. */
export function lintOpener(text: string, address: string): string | null {
  const t = text.trim();
  if (!t) return "kosong";
  if (wordCount(t) > 60) return "lebih dari 60 kata";
  if (!t.endsWith("?")) return "tidak diakhiri pertanyaan";
  if (hasUrl(t)) return "berisi tautan";
  if (/\bRp\b|\d\s?(jt|juta|rb|ribu)\b/i.test(t)) return "menyebut harga";
  if (/karawang/i.test(t) && !/karawang/i.test(address)) return "menyebut Karawang padahal lead bukan dari Karawang";
  return null;
}

/** Greeting sentence, body, then the closing question, each as its own WhatsApp paragraph. */
export function formatOpener(text: string): string {
  const sentences = text.trim().split(/(?<=[.!?])\s+(?=[A-Z])/);
  if (sentences.length < 3) return sentences.join("\n\n");
  return [sentences[0], sentences.slice(1, -1).join(" "), sentences[sentences.length - 1]].join("\n\n");
}

const normalizeMoney = (s: string) => s.toLowerCase().replace(/[\s.]/g, "").replace(/juta/g, "jt").replace(/ribu/g, "rb");

/**
 * Returns null when the reply is acceptable. Every amount must come from the price
 * table or the owner's knowledge text, and every link must be mfweb's or appear in that text.
 */
export function lintReply(text: string, knowledge = ""): string | null {
  const t = text.trim();
  if (!t) return "kosong";
  if (wordCount(t) > 90) return "terlalu panjang";
  for (const url of t.match(/(https?:\/\/|www\.)\S+/gi) ?? []) {
    const clean = url.replace(/[.,!?)]+$/, "");
    if (!/mfweb\.maffisorp\.id/i.test(clean) && !knowledge.includes(clean)) return `tautan tidak dikenal: ${clean}`;
  }
  const known = normalizeMoney(`${PRICE_TEXT} ${knowledge}`);
  const amounts = t.match(/(rp\s?)?\d[\d.,]*\s?(jt|juta|rb|ribu)?/gi) ?? [];
  for (const raw of amounts) {
    const a = normalizeMoney(raw).replace(/^rp/, "");
    const isMoney = /^rp/i.test(raw.trim()) || /(jt|rb)$/.test(a);
    if (isMoney && !known.includes(a)) return `harga tidak dikenal: ${raw.trim()}`;
  }
  return null;
}
