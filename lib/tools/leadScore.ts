/**
 * Lead potential scoring for Lead Finder and the outreach Scout. Pure functions only:
 * everything is derived from what Google Places already returns, no extra API calls.
 */

export type WebPresence = "none" | "social" | "website";
export type PotentialTier = "high" | "medium" | "low" | "excluded";
export type Potential = { score: number; tier: PotentialTier; reasons: string[]; webLabel: string | null };

// A "website" on these hosts is a social profile, link-in-bio, marketplace or free page:
// the business cares about being online but has no real site of its own, the best prospect.
const SOCIAL_HOSTS: [RegExp, string][] = [
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, "Facebook"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"],
  [/(^|\.)(x\.com|twitter\.com)$/, "X/Twitter"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)(wa\.me|wa\.link|api\.whatsapp\.com|whatsapp\.com)$/, "link WhatsApp"],
  [/(^|\.)(linktr\.ee|lynk\.id|heylink\.me|beacons\.ai|msha\.ke|bio\.link|s\.id|bit\.ly)$/, "link-in-bio"],
  [/(^|\.)(tokopedia\.com|shopee\.co\.id|bukalapak\.com|gofood\.co\.id|grab\.com)$/, "marketplace"],
  [/(^|\.)(business\.site|g\.page|sites\.google\.com|goo\.gl|maps\.app\.goo\.gl)$/, "halaman Google"],
  [/(^|\.)(blogspot\.com|wordpress\.com|wixsite\.com|weebly\.com|carrd\.co|webnode\.com|mystrikingly\.com)$/, "halaman gratis"],
];

export function classifyWebsite(url: string | null | undefined): { presence: WebPresence; label: string | null } {
  if (!url?.trim()) return { presence: "none", label: null };
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return { presence: "none", label: null };
  }
  // sites.google.com lives on a path, so check the full URL for it as well.
  const probe = /sites\.google\.com/i.test(url) ? "sites.google.com" : host;
  for (const [pattern, label] of SOCIAL_HOSTS) if (pattern.test(probe)) return { presence: "social", label };
  return { presence: "website", label: null };
}

// National chains and public institutions buy websites centrally or not at all.
const CHAIN_OR_PUBLIC =
  /\b(indomaret|alfamart|alfamidi|lawson|circle ?k|family ?mart|k-?24|kimia ?farma|apotek century|guardian|watsons|prodia|siloam|mitra keluarga|hermina|primaya|eka hospital|mayapada|bank|bca|bri|bni|mandiri|btn|bsi|cimb|pegadaian|pertamina|shell|spbu|mcdonald'?s|kfc|starbucks|j\.?co|pizza hut|hokben|richeese|mixue|chatime|erha|natasha|larissa|miniso|ace hardware|informa|samsat|puskesmas|posyandu|rsud|dinas|polres|polsek|kodim|koramil|kecamatan|kelurahan|kantor desa|balai desa|sdn|smpn|sman|smkn|kantor pos|bpjs|pln|pdam|telkom)\b/i;
const CORPORATE_MARKER = /\b(cabang|kantor pusat|head office)\b/i;

// Category words shared by unrelated businesses ("Klinik Pratama X", "Klinik Pratama Y").
const GENERIC_WORDS = new Set(
  "klinik apotek apotik toko rumah sakit rs warung warteg praktek praktik dokter dr drg bidan bengkel salon barbershop cafe kafe kedai makan resto restoran pt cv ud pratama utama gigi umum spesialis laundry dan the".split(" "),
);

/** First two distinctive words of a name, for spotting one brand repeated across a search (a chain). */
export function brandKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !GENERIC_WORDS.has(w))
    .slice(0, 2)
    .join(" ");
}

export type ScoreInput = {
  name: string;
  website: string | null;
  rating: number | null;
  ratingCount: number | null;
  businessStatus: string | null;
  phoneNorm: string;
  /** How many places in the same search share this brandKey (3+ looks like a chain). */
  brandRepeats?: number;
};

export function scoreLead(p: ScoreInput): Potential {
  const { presence, label } = classifyWebsite(p.website);
  const excluded = (why: string): Potential => ({ score: 0, tier: "excluded", reasons: [why], webLabel: label });

  if (p.businessStatus === "CLOSED_PERMANENTLY") return excluded("Tutup permanen");
  if (CHAIN_OR_PUBLIC.test(p.name)) return excluded("Jaringan besar / instansi");
  if (CORPORATE_MARKER.test(p.name) || (p.brandRepeats ?? 1) >= 3) return excluded("Cabang dari jaringan");

  let score = 0;
  const reasons: string[] = [];
  const add = (points: number, reason?: string) => {
    score += points;
    if (reason) reasons.push(reason);
  };

  // An existing web presence (Instagram etc.) shows they already invest in being found online.
  if (presence === "social") add(40, `Baru punya ${label}, belum website`);
  else if (presence === "none") add(35, "Belum punya website");
  else add(0, "Sudah punya website");

  // Reviews are the best proxy for an active business with customers (and budget).
  const reviews = p.ratingCount ?? 0;
  if (reviews >= 200) add(25, `${reviews} ulasan, ramai pelanggan`);
  else if (reviews >= 50) add(20, `${reviews} ulasan`);
  else if (reviews >= 15) add(12, `${reviews} ulasan`);
  else if (reviews >= 5) add(5);
  else add(0, "Ulasan sangat sedikit");

  const rating = p.rating ?? 0;
  if (rating >= 4.5) add(15, `Rating ${rating}`);
  else if (rating >= 4.0) add(10);
  else if (rating > 0 && rating < 3.5) add(-5, `Rating rendah (${rating})`);

  if (/^628\d{7,12}$/.test(p.phoneNorm)) add(15, "Nomor WhatsApp tersedia");
  else add(0, "Tidak ada nomor HP");

  if (p.businessStatus === "CLOSED_TEMPORARILY") add(-40, "Tutup sementara");

  score = Math.max(0, Math.min(100, score));
  const tier: PotentialTier = score >= 70 ? "high" : score >= 45 ? "medium" : "low";
  return { score, tier, reasons, webLabel: label };
}
