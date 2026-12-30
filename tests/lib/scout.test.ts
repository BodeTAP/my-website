import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  queue: 0,
  perSearch: 5,
  config: {} as Record<string, string>,
  settings: new Map<string, string>(),
  search: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/runtimeConfig", () => ({ getConfig: vi.fn(async (k: string) => h.config[k] ?? "") }));
vi.mock("@/lib/siteSettings", () => ({ getAdminPhone: vi.fn(), getSiteSettings: vi.fn() }));
vi.mock("@/lib/tools/leadFinderCore", () => ({ executeLeadFinderSearch: h.search }));
vi.mock("@/lib/whatsapp", () => ({
  normalizePhone: (p: string) => p,
  notOnWhatsApp: vi.fn(async () => new Set()),
  gatewayOnline: vi.fn(),
  sendWA: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    siteSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
        const value = h.settings.get(where.key);
        return value === undefined ? null : { value };
      }),
      upsert: vi.fn(async ({ where, update }: { where: { key: string }; update: { value: string } }) => {
        h.settings.set(where.key, update.value);
      }),
    },
    lead: {
      count: vi.fn(async () => h.queue),
      findMany: vi.fn(async () => []),
      create: vi.fn(async () => void h.queue++),
    },
  },
}));

import { parseTargets, runScout } from "@/lib/automation/outreach";

let phone = 0;
const searched = () => h.search.mock.calls.map(([a]) => a.query);

beforeEach(() => {
  vi.clearAllMocks();
  h.queue = 0;
  h.perSearch = 5;
  h.settings = new Map([["automation_enabled", "true"]]);
  h.config = { automation_daily_cap: "10", automation_targets: "a|X\nb|X\nc|X\nd|X" };
  h.search.mockImplementation(async () => ({
    places: Array.from({ length: h.perSearch }, () => ({
      name: "Toko", category: "", address: "", rating: 5, ratingCount: 50, webPresence: "none",
      businessStatus: "OPERATIONAL", phone: `62812${String(phone++).padStart(8, "0")}`,
      potential: { tier: "high", score: 80, reasons: [], webLabel: null },
    })),
  }));
});

describe("runScout", () => {
  it("lanjut ke target berikutnya sampai antrean cukup, lalu berhenti", async () => {
    expect(await runScout()).toMatchObject({ created: 10, queued: 10, searchesToday: 2 });
    expect(searched()).toEqual(["a", "b"]);
    expect(await runScout()).toMatchObject({ skipped: "queue_full" });
    expect(h.search).toHaveBeenCalledTimes(2);
  });

  it("melanjutkan rotasi dari target terakhir", async () => {
    await runScout();
    h.queue = 0;
    await runScout();
    expect(searched()).toEqual(["a", "b", "c", "d"]);
  });

  it("berhenti setelah satu putaran dan tidak melewati batas 8 pencarian per hari", async () => {
    h.perSearch = 0;
    await runScout();
    expect(h.search).toHaveBeenCalledTimes(4);
    await runScout();
    await runScout();
    expect(h.search).toHaveBeenCalledTimes(8);
    expect(await runScout()).toMatchObject({ skipped: "daily_search_limit" });
  });

  it("tetap menghitung pencarian yang gagal dan pindah target", async () => {
    h.search.mockRejectedValueOnce(new Error("quota"));
    await expect(runScout()).rejects.toThrow("quota");
    expect(JSON.parse(h.settings.get("automation_scout_state")!)).toMatchObject({ searches: 1, next: 1 });
  });
});

it("parseTargets membuang baris rusak dan duplikat", () => {
  expect(parseTargets("salon | Karawang\nSalon|karawang; rusak \n|x\nbengkel|Bekasi")).toEqual([
    { query: "salon", city: "Karawang" },
    { query: "bengkel", city: "Bekasi" },
  ]);
});
