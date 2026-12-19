import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));
const findMany = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { siteSetting: { findMany: (...a: unknown[]) => findMany(...a) } } }));

import { clearConfigCache, getConfig } from "@/lib/runtimeConfig";
import { normalizeAutomationSettingValue } from "@/lib/automationSettings";

describe("getConfig", () => {
  beforeEach(() => {
    clearConfigCache();
    findMany.mockReset();
    vi.stubEnv("WA_GATEWAY_URL", "https://env.example");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("prefers the admin (DB) value over the env var", async () => {
    findMany.mockResolvedValue([{ key: "wa_gateway_url", value: " https://db.example " }]);
    expect(await getConfig("wa_gateway_url")).toBe("https://db.example");
  });

  it("falls back to env when the DB value is empty or the DB is down", async () => {
    findMany.mockResolvedValue([{ key: "wa_gateway_url", value: "" }]);
    expect(await getConfig("wa_gateway_url")).toBe("https://env.example");
    clearConfigCache();
    findMany.mockRejectedValue(new Error("db down"));
    expect(await getConfig("wa_gateway_url")).toBe("https://env.example");
  });
});

describe("normalizeAutomationSettingValue", () => {
  it("sanitizes values and ignores unknown keys", () => {
    expect(normalizeAutomationSettingValue("automation_enabled", "yes")).toBe("false");
    expect(normalizeAutomationSettingValue("automation_enabled", "true")).toBe("true");
    expect(normalizeAutomationSettingValue("wa_provider", "other")).toBe("");
    expect(normalizeAutomationSettingValue("automation_daily_cap", "999")).toBe("100");
    expect(normalizeAutomationSettingValue("automation_daily_cap", "abc")).toBe("");
    expect(normalizeAutomationSettingValue("wa_gateway_url", "https://x.id///")).toBe("https://x.id");
    expect(normalizeAutomationSettingValue("brand_name", "x")).toBeNull();
  });
});
