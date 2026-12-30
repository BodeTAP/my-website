import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { rejectFonnteWebhook, withFonnteSecret } from "@/lib/fonnteWebhook";
import { createInvoiceNo } from "@/lib/invoiceNumber";

const URL_IN = "https://site.test/api/webhooks/fonnte/inbound";
beforeEach(() => vi.stubEnv("FONNTE_WEBHOOK_SECRET", "s3cret"));
afterEach(() => vi.unstubAllEnvs());

describe("rejectFonnteWebhook", () => {
  it("menolak semua jika secret belum diset", () => {
    vi.stubEnv("FONNTE_WEBHOOK_SECRET", "");
    expect(rejectFonnteWebhook(new Request(`${URL_IN}?secret=`))?.status).toBe(503);
  });
  it("menolak secret kosong atau salah, menerima yang benar", () => {
    expect(rejectFonnteWebhook(new Request(URL_IN))?.status).toBe(401);
    expect(rejectFonnteWebhook(new Request(`${URL_IN}?secret=x`))?.status).toBe(401);
    expect(rejectFonnteWebhook(new Request(`${URL_IN}?secret=s3cret`))).toBeNull();
    expect(rejectFonnteWebhook(new Request(URL_IN, { headers: { "x-webhook-secret": "s3cret" } }))).toBeNull();
  });
});

describe("withFonnteSecret", () => {
  it("menempelkan secret hanya ke webhook di situs sendiri", () => {
    expect(withFonnteSecret(URL_IN, "https://site.test")).toBe(`${URL_IN}?secret=s3cret`);
    for (const other of ["https://evil.test/api/webhooks/fonnte/inbound", "https://site.test/lain", "bukan url"]) {
      expect(withFonnteSecret(other, "https://site.test")).toBe(other);
    }
  });
});

it("createInvoiceNo acak dan lolos validasi API", () => {
  const all = new Set(Array.from({ length: 1000 }, () => createInvoiceNo("INV")));
  expect(all.size).toBe(1000);
  for (const no of all) expect(no).toMatch(/^INV-\d{6}-[2-9A-HJ-NP-Z]{8}$/);
});
