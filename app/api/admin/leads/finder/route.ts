import { NextRequest, NextResponse } from "next/server";
import { auth, requireAdmin } from "@/lib/auth";
import { requireApiPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/whatsapp";
import { rateLimit } from "@/lib/rateLimit";
import { getConfig } from "@/lib/runtimeConfig";
import { brandKey, classifyWebsite, scoreLead, type Potential, type WebPresence } from "@/lib/tools/leadScore";

export type PlaceLead = {
  placeId:        string;
  name:           string;
  address:        string;
  phone:          string;
  phoneNorm:      string;
  website:        string | null;
  category:       string;
  hasWebsite:     boolean;
  alreadySaved:   boolean;
  // New fields
  rating:         number | null;
  ratingCount:    number | null;
  businessStatus: "OPERATIONAL" | "CLOSED_TEMPORARILY" | "CLOSED_PERMANENTLY" | null;
  isOpen:         boolean | null;
  /** "social" = the listed website is only Instagram/Facebook/link-in-bio, i.e. no real site. */
  webPresence:    WebPresence;
  potential:      Potential;
};

type SearchMode = "standard" | "deep";
type SearchPlan = {
  fullQuery: string;
  coords: { lat: number; lng: number } | null;
  pages: number;
};

const PAGE_SIZE = 20;
const STANDARD_MAX_PAGES = 3;
const DEEP_RESULT_CAP = 240;
const DEEP_PLAN_CAP = 18;

// City → approximate lat/lng for locationBias
const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  "jakarta":          { lat: -6.2088,  lng: 106.8456 },
  "jakarta selatan":  { lat: -6.2615,  lng: 106.8106 },
  "jakarta utara":    { lat: -6.1381,  lng: 106.8451 },
  "jakarta barat":    { lat: -6.1675,  lng: 106.7637 },
  "jakarta timur":    { lat: -6.2250,  lng: 106.9004 },
  "jakarta pusat":    { lat: -6.1862,  lng: 106.8340 },
  "bandung":          { lat: -6.9175,  lng: 107.6191 },
  "surabaya":         { lat: -7.2575,  lng: 112.7521 },
  "medan":            { lat:  3.5952,  lng:  98.6722 },
  "semarang":         { lat: -6.9932,  lng: 110.4203 },
  "makassar":         { lat: -5.1477,  lng: 119.4327 },
  "palembang":        { lat: -2.9761,  lng: 104.7754 },
  "tangerang":        { lat: -6.1783,  lng: 106.6319 },
  "depok":            { lat: -6.4025,  lng: 106.7942 },
  "bekasi":           { lat: -6.2383,  lng: 106.9756 },
  "bogor":            { lat: -6.5971,  lng: 106.8060 },
  "yogyakarta":       { lat: -7.7956,  lng: 110.3695 },
  "solo":             { lat: -7.5755,  lng: 110.8243 },
  "malang":           { lat: -7.9797,  lng: 112.6304 },
  "denpasar":         { lat: -8.6705,  lng: 115.2126 },
  "bali":             { lat: -8.3405,  lng: 115.0920 },
  "kuta":             { lat: -8.7215,  lng: 115.1685 },
  "seminyak":         { lat: -8.6897,  lng: 115.1609 },
  "ubud":             { lat: -8.5069,  lng: 115.2625 },
  "canggu":           { lat: -8.6478,  lng: 115.1385 },
  "sanur":            { lat: -8.7058,  lng: 115.2620 },
  "nusa dua":         { lat: -8.7997,  lng: 115.2320 },
  "gianyar":          { lat: -8.5352,  lng: 115.3314 },
  "tabanan":          { lat: -8.5407,  lng: 115.1253 },
  "singaraja":        { lat: -8.1120,  lng: 115.0882 },
  "karangasem":       { lat: -8.4537,  lng: 115.6120 },
  "jimbaran":         { lat: -8.7882,  lng: 115.1607 },
  "balikpapan":       { lat: -1.2675,  lng: 116.8289 },
  "samarinda":        { lat: -0.5022,  lng: 117.1536 },
  "pontianak":        { lat: -0.0263,  lng: 109.3425 },
  "pekanbaru":        { lat:  0.5071,  lng: 101.4478 },
  "batam":            { lat:  1.0456,  lng: 104.0305 },
  "manado":           { lat:  1.4748,  lng: 124.8421 },
  "banjarmasin":      { lat: -3.3194,  lng: 114.5908 },
  "padang":           { lat: -0.9471,  lng: 100.4172 },
  "lampung":          { lat: -5.4292,  lng: 105.2613 },
  "cirebon":          { lat: -6.7063,  lng: 108.5570 },
  "tasikmalaya":      { lat: -7.3274,  lng: 108.2207 },
  "sukabumi":         { lat: -6.9277,  lng: 106.9300 },
  "cilegon":          { lat: -6.0023,  lng: 106.0052 },
  "serang":           { lat: -6.1201,  lng: 106.1503 },
};

function getCityCoords(query: string): { lat: number; lng: number } | null {
  const lower = query.toLowerCase();
  for (const [city, coords] of Object.entries(CITY_COORDS)) {
    if (lower.includes(city)) return coords;
  }
  return null;
}

function uniqueStrings(values: string[]) {
  const seen = new Set<string>();
  return values
    .map((value) => value.trim())
    .filter(Boolean)
    .filter((value) => {
      const key = value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function buildKeywordVariants(query: string) {
  const normalized = query.trim().toLowerCase();
  const variants = [query];

  if (normalized.includes("salon") || normalized.includes("kecantikan") || normalized.includes("beauty")) {
    variants.push("salon kecantikan", "beauty salon", "salon", "hair salon", "klinik kecantikan", "nail salon", "spa kecantikan");
  } else if (normalized.includes("restoran") || normalized.includes("makan") || normalized.includes("kuliner")) {
    variants.push("restoran", "rumah makan", "warung makan", "tempat makan", "kuliner");
  } else if (normalized.includes("kafe") || normalized.includes("cafe") || normalized.includes("kopi")) {
    variants.push("kafe", "cafe", "coffee shop", "kedai kopi");
  } else if (normalized.includes("klinik") || normalized.includes("dokter")) {
    variants.push("klinik", "klinik kesehatan", "praktek dokter", "medical clinic");
  } else {
    variants.push(`${query} terdekat`, `${query} terbaik`, `${query} murah`);
  }

  return uniqueStrings(variants).slice(0, 7);
}

function buildAreaVariants(city: string) {
  const trimmed = city.trim();
  if (!trimmed) return [""];

  const normalized = trimmed.toLowerCase();
  const areaMap: Record<string, string[]> = {
    bandung: ["Bandung", "Kota Bandung", "Cimahi", "Kabupaten Bandung", "Bandung Barat", "Dago Bandung", "Setiabudi Bandung", "Buahbatu Bandung", "Antapani Bandung", "Cibiru Bandung"],
    jakarta: ["Jakarta", "Jakarta Selatan", "Jakarta Utara", "Jakarta Barat", "Jakarta Timur", "Jakarta Pusat"],
    surabaya: ["Surabaya", "Surabaya Barat", "Surabaya Timur", "Surabaya Selatan", "Surabaya Utara", "Sidoarjo", "Gresik"],
    denpasar: ["Denpasar", "Kuta", "Seminyak", "Sanur", "Canggu", "Jimbaran", "Ubud"],
    yogyakarta: ["Yogyakarta", "Sleman", "Bantul", "Wates", "Gunungkidul"],
    tangerang: ["Tangerang", "Kota Tangerang", "Kabupaten Tangerang", "Tangerang Selatan"],
    bekasi: ["Bekasi", "Kota Bekasi", "Kabupaten Bekasi", "Cikarang"],
    bogor: ["Bogor", "Kota Bogor", "Kabupaten Bogor", "Cibinong"],
  };

  for (const [key, areas] of Object.entries(areaMap)) {
    if (normalized.includes(key)) return uniqueStrings([trimmed, ...areas]).slice(0, 10);
  }

  return [trimmed];
}

function buildSearchPlans(query: string, city: string, mode: SearchMode, standardPages: number): SearchPlan[] {
  const fullQuery = city.trim() ? `${query.trim()} di ${city.trim()}` : query.trim();
  const baseCoords = getCityCoords(fullQuery) ?? getCityCoords(city);

  if (mode === "standard") {
    return [{ fullQuery, coords: baseCoords, pages: standardPages }];
  }

  const plans: SearchPlan[] = [{ fullQuery, coords: baseCoords, pages: STANDARD_MAX_PAGES }];
  const seen = new Set([fullQuery.toLowerCase()]);
  const keywords = buildKeywordVariants(query);
  const areas = buildAreaVariants(city);

  for (const keyword of keywords) {
    for (const area of areas) {
      const nextQuery = area ? `${keyword} di ${area}` : keyword;
      const key = nextQuery.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      plans.push({
        fullQuery: nextQuery,
        coords: getCityCoords(nextQuery) ?? getCityCoords(area),
        pages: 1,
      });
      if (plans.length >= DEEP_PLAN_CAP) return plans;
    }
  }

  return plans;
}

function getRawPlaceKey(place: Record<string, unknown>) {
  const id = place.id as string | undefined;
  if (id) return `id:${id}`;

  const name = (place.displayName as { text?: string } | undefined)?.text ?? "";
  const address = (place.formattedAddress as string | undefined) ?? "";
  const phone = (place.nationalPhoneNumber as string | undefined) ?? "";
  return `fallback:${name.toLowerCase()}|${address.toLowerCase()}|${phone}`;
}

export async function POST(req: NextRequest) {
  if (await requireAdmin()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const denied = await requireApiPermission("leads");
  if (denied) return denied;

  // Rate limit: 30 searches per hour per admin session
  const session = await auth();
  const adminEmail = session?.user?.email ?? "unknown";
  const { allowed, retryAfterMs } = await rateLimit(`finder:${adminEmail}`, 30, 60 * 60 * 1000);
  if (!allowed) {
    return NextResponse.json(
      { error: `Terlalu banyak pencarian. Coba lagi dalam ${Math.ceil(retryAfterMs / 60000)} menit.` },
      { status: 429 }
    );
  }

  const apiKey = await getConfig("google_places_api_key");
  if (!apiKey) return NextResponse.json({ error: "Google Places API key belum dikonfigurasi (Pengaturan → Automation)" }, { status: 503 });

  try {
    const { query, pages = 3, city = "", mode = "standard" } = await req.json();
    if (!query?.trim()) return NextResponse.json({ error: "Query tidak boleh kosong" }, { status: 400 });

    const searchMode: SearchMode = mode === "deep" ? "deep" : "standard";

    // Build full query — combine category + city
    const fullQuery = city?.trim() ? `${query.trim()} di ${city.trim()}` : query.trim();

    const FIELD_MASK = [
      "places.id",
      "places.displayName",
      "places.formattedAddress",
      "places.nationalPhoneNumber",
      "places.websiteUri",
      "places.primaryTypeDisplayName",
      "places.rating",
      "places.userRatingCount",
      "places.businessStatus",
      "places.currentOpeningHours",
      "nextPageToken",
    ].join(",");

    const fetchPage = async (textQuery: string, coords: { lat: number; lng: number } | null, pageToken?: string) => {
      const body: Record<string, unknown> = {
        textQuery,
        pageSize: PAGE_SIZE,
        languageCode:   "id",
      };

      // Use locationBias with circle if we have city coordinates
      if (coords) {
        body.locationBias = {
          circle: {
            center: { latitude: coords.lat, longitude: coords.lng },
            radius: 30000, // 30km radius
          },
        };
      }

      if (pageToken) body.pageToken = pageToken;

      const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: {
          "Content-Type":     "application/json",
          "X-Goog-Api-Key":   apiKey,
          "X-Goog-FieldMask": FIELD_MASK,
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(`Google Places API error ${res.status}: ${JSON.stringify(err)}`);
      }
      return res.json() as Promise<{ places?: Record<string, unknown>[]; nextPageToken?: string }>;
    };

    const maxPages = Math.min(Math.max(1, Number(pages) || 1), STANDARD_MAX_PAGES);
    const searchPlans = buildSearchPlans(query.trim(), city.trim(), searchMode, maxPages);
    const rawByKey = new Map<string, Record<string, unknown>>();
    let rawTotal = 0;

    const addRawPlaces = (records: Record<string, unknown>[]) => {
      rawTotal += records.length;
      for (const place of records) {
        if (rawByKey.size >= DEEP_RESULT_CAP) break;
        rawByKey.set(getRawPlaceKey(place), place);
      }
    };

    const fetchPlan = async (plan: SearchPlan) => {
      const records: Record<string, unknown>[] = [];
      let nextToken: string | undefined;

      for (let i = 0; i < plan.pages; i++) {
        const data = await fetchPage(plan.fullQuery, plan.coords, nextToken);
        records.push(...(data.places ?? []));
        nextToken = data.nextPageToken;
        if (!nextToken) break;
      }

      return records;
    };

    const [basePlan, ...variantPlans] = searchPlans;
    addRawPlaces(await fetchPlan(basePlan));

    if (searchMode === "deep" && rawByKey.size < DEEP_RESULT_CAP) {
      for (let i = 0; i < variantPlans.length; i += 4) {
        const batch = variantPlans.slice(i, i + 4);
        const settled = await Promise.allSettled(batch.map((plan) => fetchPlan(plan)));

        for (const result of settled) {
          if (result.status === "fulfilled") addRawPlaces(result.value);
          if (rawByKey.size >= DEEP_RESULT_CAP) break;
        }

        if (rawByKey.size >= DEEP_RESULT_CAP) break;
      }
    }

    const allRaw = Array.from(rawByKey.values());
    const brandCounts = new Map<string, number>();
    for (const p of allRaw) {
      const key = brandKey((p.displayName as { text?: string })?.text ?? "");
      if (key) brandCounts.set(key, (brandCounts.get(key) ?? 0) + 1);
    }

    const places: PlaceLead[] = allRaw.map((p) => {
      const name           = (p.displayName as { text?: string })?.text ?? "";
      const phone          = (p.nationalPhoneNumber as string) ?? "";
      const website        = (p.websiteUri as string) ?? null;
      const businessStatus = (p.businessStatus as PlaceLead["businessStatus"]) ?? null;
      const openingHours   = p.currentOpeningHours as { openNow?: boolean } | undefined;

      return {
        placeId:        (p.id as string) ?? "",
        name,
        address:        (p.formattedAddress as string) ?? "",
        phone,
        phoneNorm:      phone ? normalizePhone(phone) : "",
        website,
        category:       (p.primaryTypeDisplayName as { text?: string })?.text ?? "",
        hasWebsite:     !!website,
        alreadySaved:   false,
        rating:         typeof p.rating === "number" ? Math.round(p.rating * 10) / 10 : null,
        ratingCount:    typeof p.userRatingCount === "number" ? p.userRatingCount : null,
        businessStatus,
        isOpen:         openingHours?.openNow ?? null,
        webPresence:    classifyWebsite(website).presence,
        potential:      scoreLead({
          name,
          website,
          rating:        typeof p.rating === "number" ? p.rating : null,
          ratingCount:   typeof p.userRatingCount === "number" ? p.userRatingCount : null,
          businessStatus,
          phoneNorm:     phone ? normalizePhone(phone) : "",
          brandRepeats:  brandCounts.get(brandKey(name)) ?? 1,
        }),
      };
    });

    // Cek nomor mana yang sudah ada di DB
    const phones = places.map((p) => p.phoneNorm).filter(Boolean);
    if (phones.length > 0) {
      const existing = await prisma.lead.findMany({
        where:  { whatsapp: { in: phones } },
        select: { whatsapp: true },
      });
      const savedPhones = new Set(existing.map((e) => e.whatsapp));
      for (const p of places) {
        if (p.phoneNorm && savedPhones.has(p.phoneNorm)) p.alreadySaved = true;
      }
    }

    return NextResponse.json({
      places,
      total:     places.length,
      fullQuery,
      mode:      searchMode,
      searchQueries: searchPlans.length,
      rawTotal,
      usedBias:  searchPlans.some((plan) => !!plan.coords),
    });
  } catch (err) {
    console.error("[LeadFinder]", err);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
