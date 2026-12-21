/**
 * Settings edited in Admin → Pengaturan → Automation. Kept apart from
 * SITE_SETTING_DEFAULTS on purpose: getSiteSettings() feeds public layouts, and
 * these include secrets. Empty string = "not set here", so runtimeConfig falls
 * back to the matching Vercel env var.
 */
export const AUTOMATION_SETTING_DEFAULTS: Record<string, string> = {
  automation_enabled: "false",
  automation_targets: "",
  automation_daily_cap: "",
  automation_gemini_model: "",
  gemini_api_key: "",
  google_places_api_key: "",
  mcp_api_key: "",
  cron_secret: "",
  automation_knowledge: "",
  automation_alert_email: "",
  wa_provider: "",
  wa_gateway_url: "",
  wa_gateway_api_key: "",
  wa_gateway_webhook_secret: "",
};

export function normalizeAutomationSettingValue(key: string, value: unknown): string | null {
  if (!(key in AUTOMATION_SETTING_DEFAULTS)) return null;
  const raw = String(value ?? "").trim();
  if (key === "automation_enabled") return raw === "true" ? "true" : "false";
  if (key === "wa_provider") return raw === "gateway" ? "gateway" : "";
  if (key === "automation_daily_cap") {
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? String(Math.min(Math.max(n, 1), 100)) : "";
  }
  if (key === "automation_knowledge") return raw.slice(0, 6000);
  if (key === "wa_gateway_url") return raw.replace(/\/+$/, "");
  if (key === "automation_alert_email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) ? raw.toLowerCase() : "";
  return raw;
}
