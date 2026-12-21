import "server-only";
import { fonnteValidateNumbers } from "./fonnte";
import { getFonnteKey } from "./getFonnteKey";
import { getConfig } from "./runtimeConfig";

const FONNTE_URL = "https://api.fonnte.com/send";

/** Normalize Indonesian phone to 628xxx format (no +, no spaces).
 *  Normalizes purely by leading prefix — no length heuristic — so unusually
 *  long inputs are still prefixed consistently and caught by length validation
 *  at the call site instead of silently passing through unprefixed. */
export function normalizePhone(raw: string): string {
  let n = (raw ?? "").replace(/\D/g, "");
  if (!n) return "";
  // Strip a leading international "00" (e.g. 0062 → 62).
  if (n.startsWith("00")) n = n.slice(2);
  if (n.startsWith("62")) return n;
  if (n.startsWith("0")) return "62" + n.slice(1);
  if (n.startsWith("8")) return "62" + n;
  return n;
}

type GatewayResult = { status: number; data: Record<string, unknown> | null };

/** One authenticated call to the self-hosted gateway (separate `wa-gateway` repo); null when it is not configured or unreachable. */
async function gatewayPost(path: string, body: unknown, timeoutMs = 20_000): Promise<GatewayResult | null> {
  const url = (await getConfig("wa_gateway_url")).replace(/\/$/, "");
  const key = await getConfig("wa_gateway_api_key");
  if (!url || !key) {
    console.error("[WA Gateway] URL / API key belum dikonfigurasi (Admin → Pengaturan → Automation)");
    return null;
  }
  try {
    const res = await fetch(`${url}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  } catch (err) {
    console.error(`[WA Gateway] ${path} fetch error:`, err);
    return null;
  }
}

type SendOptions = {
  /** Never fall back to Fonnte: replies must come from the number the AI conversation runs on. */
  gatewayOnly?: boolean;
  /** Show "typing…" this long before sending (gateway only, max 20s). */
  typingMs?: number;
  /** Blue-tick the contact's unread messages first (gateway only). */
  markRead?: boolean;
};

async function sendViaGateway(phone: string, message: string, opts: SendOptions = {}): Promise<boolean> {
  const extra = {
    ...(opts.typingMs ? { typingMs: opts.typingMs } : {}),
    ...(opts.markRead ? { markRead: true } : {}),
  };
  const result = await gatewayPost(
    "/api/sendText",
    { to: `${phone}@c.us`, content: message, ...extra },
    20_000 + (opts.typingMs ?? 0),
  );
  if (!result || result.status !== 200 || !result.data?.success) {
    if (result) console.error("[WA Gateway] error:", result.status, JSON.stringify(result.data));
    return false;
  }
  console.log("[WA Gateway] Terkirim ke", phone);
  return true;
}

/** True when the gateway answers and its WhatsApp session is linked. */
export async function gatewayOnline(): Promise<boolean> {
  const url = (await getConfig("wa_gateway_url")).replace(/\/$/, "");
  if (!url) return false;
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(10_000) });
    const data = (await res.json().catch(() => null)) as { connected?: boolean } | null;
    return res.ok && data?.connected === true;
  } catch {
    return false;
  }
}

/** Send a file (e.g. an invoice PDF) through the gateway. Fonnte has no equivalent here, so false means "not sent". */
export async function sendWADocument(
  to: string,
  file: { bytes: Uint8Array; filename: string; mimetype?: string; caption?: string },
): Promise<boolean> {
  const phone = normalizePhone(to);
  if (phone.length < 10) return false;
  const result = await gatewayPost(
    "/api/sendDocument",
    {
      to: `${phone}@c.us`,
      base64: Buffer.from(file.bytes).toString("base64"),
      filename: file.filename,
      mimetype: file.mimetype ?? "application/pdf",
      caption: file.caption,
    },
    60_000,
  );
  const ok = result?.status === 200 && result.data?.success === true;
  if (!ok) console.error("[WA Gateway] sendDocument gagal:", result?.status, JSON.stringify(result?.data));
  return ok;
}

/**
 * Normalized numbers that are NOT registered on WhatsApp. Best-effort: the gateway is asked
 * first, then Fonnte; when neither can answer, an empty set (nothing is filtered out).
 */
export async function notOnWhatsApp(rawPhones: string[]): Promise<Set<string>> {
  const phones = [...new Set(rawPhones.map(normalizePhone).filter((p) => p.length >= 10))];
  if (phones.length === 0) return new Set();

  if ((await getConfig("wa_provider")) === "gateway") {
    const missing = new Set<string>();
    let answered = true;
    for (let i = 0; i < phones.length && answered; i += 50) {
      const result = await gatewayPost("/api/checkNumbers", { numbers: phones.slice(i, i + 50) }, 30_000);
      const list = result?.status === 200 ? result.data?.notRegistered : null;
      if (Array.isArray(list)) list.forEach((n) => missing.add(normalizePhone(String(n))));
      else answered = false;
    }
    if (answered) return missing;
  }

  try {
    const key = await getFonnteKey();
    if (!key) return new Set();
    const validation = await fonnteValidateNumbers(key, phones);
    return validation.status ? new Set(validation.not_registered.map((n) => normalizePhone(n))) : new Set();
  } catch {
    return new Set();
  }
}

/** Send a WhatsApp message. Uses the self-hosted gateway when WA_PROVIDER=gateway,
 *  falling back to Fonnte if the gateway fails (unless `opts.gatewayOnly`). Returns true on success.
 *  Pass apiKey explicitly for bulk sends (pre-fetched via getFonnteKey from lib/getFonnteKey). */
export async function sendWA(
  to: string,
  message: string,
  apiKey?: string,
  opts: SendOptions = {},
): Promise<boolean> {
  if (!to?.trim()) {
    console.warn("[WA] Nomor tujuan kosong — pesan tidak dikirim");
    return false;
  }

  const phone = normalizePhone(to);
  if (phone.length < 10) {
    console.error("[WA] Nomor tidak valid setelah normalisasi:", phone);
    return false;
  }

  if (opts.gatewayOnly) return sendViaGateway(phone, message, opts);
  if ((await getConfig("wa_provider")) === "gateway" && (await sendViaGateway(phone, message, opts))) {
    return true;
  }

  // Fallback to DB key if not provided and env var is missing
  const key = apiKey ?? (await getFonnteKey());

  if (!key) {
    console.error("[WA] FONNTE_API_KEY belum dikonfigurasi (cek env var atau database SiteSetting)");
    return false;
  }

  // Fonnte lebih stabil dengan URLSearchParams daripada JSON
  const body = new URLSearchParams({
    target: phone,
    message,
    countryCode: "62",
  });

  try {
    const res = await fetch(FONNTE_URL, {
      method: "POST",
      headers: { Authorization: key },
      body,
    });
    const data = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;

    if (!res.ok || data?.status === false) {
      console.error("[WA] Fonnte error:", res.status, JSON.stringify(data));
      return false;
    }

    console.log("[WA] Terkirim ke", phone, "→", data?.status ?? "ok");
    return true;
  } catch (err) {
    console.error("[WA] Fetch error:", err);
    return false;
  }
}

// ── Batch sender (rotator) ─────────────────────────────────────────────────────

type BatchItem = {
  phone: string; // raw phone, will be normalized
  message: string;
};

type BatchResult = {
  phone: string;
  ok: boolean;
};

/**
 * Send multiple WhatsApp messages in a SINGLE Fonnte API call using the
 * `data` parameter. Benefits vs sequential sendWA() calls:
 *
 * 1. No server-side delay loop → zero risk of Vercel function timeout.
 * 2. Fonnte handles the delay internally (4–8 seconds random between messages).
 * 3. When multiple API tokens are passed (comma-separated), Fonnte
 *    automatically rotates the sending device per message — built-in rotator.
 *
 * @param items   Array of { phone, message } objects.
 * @param apiKeys Array of Fonnte tokens (all must belong to same account).
 *                Fonnte will rotate devices when more than one token is given.
 * @param delayRange Random delay range in seconds between messages, default "4-8".
 */
export async function sendWABatch(
  items: BatchItem[],
  apiKeys: string[],
  delayRange = "4-8",
): Promise<BatchResult[]> {
  if (!apiKeys.length) {
    console.error("[WA Batch] No Fonnte API keys configured");
    return items.map((i) => ({ phone: i.phone, ok: false }));
  }
  if (!items.length) return [];

  // Join multiple tokens → Fonnte rotates devices automatically
  const authHeader = apiKeys.join(",");

  // Build the data array — each item is one message with a random delay
  const dataPayload = items.map((item, idx) => ({
    target: normalizePhone(item.phone),
    message: item.message,
    countryCode: "62",
    // First message is sent immediately, rest get the delay
    ...(idx > 0 ? { delay: delayRange } : {}),
  }));

  // `data` must be a JSON string per Fonnte docs
  const body = new URLSearchParams({
    data: JSON.stringify(dataPayload),
  });

  try {
    const res = await fetch(FONNTE_URL, {
      method: "POST",
      headers: { Authorization: authHeader },
      body,
    });

    const json = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;

    if (!res.ok || json?.status === false) {
      console.error(
        "[WA Batch] Fonnte error:",
        res.status,
        JSON.stringify(json),
      );
      // Mark all as failed on API-level error
      return items.map((i) => ({ phone: i.phone, ok: false }));
    }

    console.log(
      `[WA Batch] Queued ${items.length} messages via ${apiKeys.length} device(s) →`,
      json?.detail ?? "ok",
    );

    // Fonnte queues all successfully — mark all as ok
    return items.map((i) => ({ phone: i.phone, ok: true }));
  } catch (err) {
    console.error("[WA Batch] Fetch error:", err);
    return items.map((i) => ({ phone: i.phone, ok: false }));
  }
}

// ── Rotated batch sender (per-message delay + per-device rotation) ─────────────

type RotatedBatchItem = BatchItem & {
  delayRange: string; // per-message delay like "25-38"
};

/**
 * Advanced batch sender with:
 * 1. Per-message custom delay (non-linear, bell-curve, burst pauses)
 * 2. Per-device rotation: each sub-batch of BATCH_SIZE messages uses a
 *    different Fonnte token, so messages come from different physical devices.
 *
 * Strategy: split items into chunks of BATCH_SIZE, send each chunk with a
 * different API key. Within each chunk, use the per-message delay schedule.
 */
export async function sendWABatchRotated(
  items: RotatedBatchItem[],
  apiKeys: string[],
): Promise<BatchResult[]> {
  if (!apiKeys.length) {
    console.error("[WA Rotated] No Fonnte API keys configured");
    return items.map((i) => ({ phone: i.phone, ok: false }));
  }
  if (!items.length) return [];

  // If only one key, fall back to single-batch with per-message delays
  if (apiKeys.length === 1) {
    return _sendChunk(items, apiKeys[0]);
  }

  // Split into sub-batches — each assigned to a different device
  const BATCH_SIZE = Math.ceil(items.length / apiKeys.length);
  const results: BatchResult[] = new Array(items.length);

  const chunks: Array<{ items: RotatedBatchItem[]; key: string; startIdx: number }> = [];
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const keyIdx = Math.floor(i / BATCH_SIZE) % apiKeys.length;
    chunks.push({
      items: items.slice(i, i + BATCH_SIZE),
      key: apiKeys[keyIdx],
      startIdx: i,
    });
  }

  // Send chunks sequentially (not parallel) to avoid flooding Fonnte
  for (const chunk of chunks) {
    const chunkResults = await _sendChunk(chunk.items, chunk.key);
    chunkResults.forEach((r, i) => {
      results[chunk.startIdx + i] = r;
    });
  }

  return results;
}

async function _sendChunk(
  items: RotatedBatchItem[],
  apiKey: string,
): Promise<BatchResult[]> {
  const dataPayload = items.map((item, idx) => ({
    target: normalizePhone(item.phone),
    message: item.message,
    countryCode: "62",
    ...(idx > 0 ? { delay: item.delayRange } : {}),
  }));

  const body = new URLSearchParams({ data: JSON.stringify(dataPayload) });

  try {
    const res = await fetch(FONNTE_URL, {
      method: "POST",
      headers: { Authorization: apiKey },
      body,
    });

    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;

    if (!res.ok || json?.status === false) {
      console.error("[WA Rotated] Fonnte error:", res.status, JSON.stringify(json));
      return items.map((i) => ({ phone: i.phone, ok: false }));
    }

    console.log(
      `[WA Rotated] Queued ${items.length} messages via key …${apiKey.slice(-6)} →`,
      json?.detail ?? "ok",
    );
    return items.map((i) => ({ phone: i.phone, ok: true }));
  } catch (err) {
    console.error("[WA Rotated] Fetch error:", err);
    return items.map((i) => ({ phone: i.phone, ok: false }));
  }
}

// ── Message templates ──────────────────────────────────────────────────────────
// Re-exported from lib/waTemplates.ts (no Node.js deps — safe for Client Components)
export { waMsg } from "./waTemplates";
