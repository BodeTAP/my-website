import { getConfig } from "@/lib/runtimeConfig";
import { getClientIP, rateLimit } from "@/lib/rateLimit";

const place = "ChIJp1cQNgB3aS4RpUtKPP6c_MQ";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const unavailable = (status: number) =>
    Response.json({ unavailable: true }, { status, headers });

  if (request.headers.get("sec-fetch-site") === "cross-site") return unavailable(403);
  const key = await getConfig("google_places_api_key");
  if (!key) return unavailable(503);

  // Place Details with reviews is metered. Limit both individual and total usage.
  const ip = getClientIP(request);
  if (!(await rateLimit("bjt:reviews:" + ip, 12, 60000)).allowed ||
      !(await rateLimit("bjt:reviews:total", 100, 3600000)).allowed) {
    return unavailable(429);
  }

  try {
    const result = await fetch("https://places.googleapis.com/v1/places/" + place + "?languageCode=id", {
      headers: {
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "rating,userRatingCount,reviews.rating,reviews.originalText,reviews.authorAttribution,reviews.googleMapsUri",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!result.ok) {
      console.warn("BJT Place Details", result.status);
      return unavailable(502);
    }
    const { rating, userRatingCount, reviews = [] } = await result.json();
    return Response.json({ rating, userRatingCount, reviews }, { headers });
  } catch {
    return unavailable(502);
  }
}
