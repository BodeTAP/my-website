import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

const sha256 = (s: string) => createHash("sha256").update(s).digest();
const getSecret = () => process.env.FONNTE_WEBHOOK_SECRET?.trim() ?? "";

/**
 * Gate for every /api/webhooks/fonnte/* route. Fails closed: without
 * FONNTE_WEBHOOK_SECRET nobody is let in. Returns null when the caller is allowed.
 */
export function rejectFonnteWebhook(req: Request): Response | null {
  const expected = getSecret();
  if (!expected) {
    console.error("[Fonnte Webhook] FONNTE_WEBHOOK_SECRET belum diset, webhook ditolak");
    return Response.json({ ok: false, error: "Webhook not configured" }, { status: 503 });
  }
  const provided =
    req.headers.get("x-webhook-secret") ??
    req.headers.get("x-fonnte-secret") ??
    new URL(req.url).searchParams.get("secret") ??
    "";
  if (timingSafeEqual(sha256(provided), sha256(expected))) return null;
  return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
}

/** Fonnte cannot send custom headers, so our own webhook URLs carry the secret as `?secret=`. */
export function withFonnteSecret(url: unknown, siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? ""): unknown {
  const secret = getSecret();
  if (!secret || typeof url !== "string") return url;
  try {
    const parsed = new URL(url);
    // Only ever hand the secret to our own site.
    if (parsed.origin !== new URL(siteUrl).origin) return url;
    if (!parsed.pathname.startsWith("/api/webhooks/fonnte/")) return url;
    parsed.searchParams.set("secret", secret);
    return parsed.toString();
  } catch {
    return url;
  }
}
