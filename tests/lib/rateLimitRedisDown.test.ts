import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

// Redis configured but every call fails (bad creds / archived DB / network).
vi.mock("@upstash/redis", () => ({
  Redis: class {
    incr = vi.fn(async () => {
      throw new Error("WRONGPASS invalid or missing auth token");
    });
    expire = vi.fn();
    ttl = vi.fn();
  },
}));

describe("rateLimit() — Redis outage", () => {
  let rateLimit: typeof import("@/lib/rateLimit").rateLimit;

  beforeAll(async () => {
    vi.stubEnv("KV_REST_API_URL", "https://example.upstash.io");
    vi.stubEnv("KV_REST_API_TOKEN", "token");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.resetModules();
    ({ rateLimit } = await import("@/lib/rateLimit"));
  });

  afterAll(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("tidak melempar error dan memakai fallback in-memory", async () => {
    const key = `redis-down-${Date.now()}`;
    await expect(rateLimit(key, 2, 60_000)).resolves.toMatchObject({ allowed: true, remaining: 1 });
    await rateLimit(key, 2, 60_000);
    const blocked = await rateLimit(key, 2, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(console.error).toHaveBeenCalled();
  });
});
