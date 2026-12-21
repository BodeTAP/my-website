import "server-only";
import { prisma } from "@/lib/prisma";

/** Admin-editable setting (DB, see lib/automationSettings.ts) → fallback to the Vercel env var. */
const ENV_FALLBACK = {
  wa_provider: "WA_PROVIDER",
  wa_gateway_url: "WA_GATEWAY_URL",
  wa_gateway_api_key: "WA_GATEWAY_API_KEY",
  wa_gateway_webhook_secret: "WA_GATEWAY_WEBHOOK_SECRET",
  gemini_api_key: "GEMINI_API_KEY",
  automation_gemini_model: "AUTOMATION_GEMINI_MODEL",
  automation_targets: "AUTOMATION_TARGETS",
  automation_daily_cap: "AUTOMATION_DAILY_CAP",
  google_places_api_key: "GOOGLE_PLACES_API_KEY",
  mcp_api_key: "MCP_API_KEY",
  cron_secret: "CRON_SECRET",
  automation_knowledge: "AUTOMATION_KNOWLEDGE",
  automation_alert_email: "ADMIN_EMAIL",
} as const;

export type ConfigKey = keyof typeof ENV_FALLBACK;

const TTL_MS = 30_000; // shortcut: per-instance cache, other serverless instances see edits within 30s
let cache: { at: number; rows: Map<string, string> } | null = null;

async function dbRows(): Promise<Map<string, string>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.rows;
  const rows = new Map<string, string>();
  try {
    const found = await prisma.siteSetting.findMany({ where: { key: { in: Object.keys(ENV_FALLBACK) } } });
    for (const r of found) rows.set(r.key, r.value.trim());
  } catch (err) {
    console.error("[runtimeConfig] DB tidak terbaca, memakai env saja:", err);
  }
  cache = { at: Date.now(), rows };
  return rows;
}

export async function getConfig(key: ConfigKey): Promise<string> {
  return (await dbRows()).get(key) || process.env[ENV_FALLBACK[key]]?.trim() || "";
}

export function clearConfigCache() {
  cache = null;
}
