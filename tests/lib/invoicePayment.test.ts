import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, prisma } = vi.hoisted(() => {
  const tx = {
    invoice: { updateMany: vi.fn() },
    creditTransaction: { findFirst: vi.fn(), create: vi.fn() },
    creditPackage: { findUnique: vi.fn() },
    clientCredit: { upsert: vi.fn() },
  };
  return {
    tx,
    prisma: {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      invoice: { updateMany: vi.fn() },
    },
  };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/lib/tripay", () => ({ createTransaction: vi.fn(), getTransaction: vi.fn() }));

import { getOrCreateCheckout, settleInvoice } from "@/lib/invoicePayment";
import { createTransaction, getTransaction } from "@/lib/tripay";

const creditInvoice = {
  id: "inv1",
  invoiceNo: "PKG-1",
  clientId: "c1",
  lineItems: [{ name: "Paket", price: 50000, type: "credit_package", packageId: "p1", credits: 100, bonusCredit: 10 }],
};

beforeEach(() => {
  vi.clearAllMocks();
  tx.invoice.updateMany.mockResolvedValue({ count: 1 });
  tx.creditTransaction.findFirst.mockResolvedValue(null);
  tx.creditPackage.findUnique.mockResolvedValue({ name: "Hemat", credits: 5, bonusCredit: 0 });
  tx.clientCredit.upsert.mockResolvedValue({ balance: 110 });
});

describe("settleInvoice", () => {
  const settle = (inv: Parameters<typeof settleInvoice>[0] = creditInvoice) => settleInvoice(inv, "T1", new Date());

  it("menambah kredit sesuai yang dibeli, bukan isi paket terbaru", async () => {
    expect(await settle()).toBe(true);
    expect(tx.clientCredit.upsert.mock.calls[0][0].update.balance.increment).toBe(110);
  });

  it("tidak menambah kredit dua kali", async () => {
    tx.invoice.updateMany.mockResolvedValue({ count: 0 });
    expect(await settle()).toBe(false);
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.creditTransaction.findFirst.mockResolvedValue({ id: "old" });
    expect(await settle()).toBe(true);
    expect(tx.clientCredit.upsert).not.toHaveBeenCalled();
  });

  it("melempar error dari dalam transaksi jika penambahan kredit gagal", async () => {
    tx.clientCredit.upsert.mockRejectedValue(new Error("db down"));
    await expect(settle()).rejects.toThrow("db down");
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.invoice.updateMany).not.toHaveBeenCalled();
  });

  it("tidak menyentuh kredit untuk invoice jasa", async () => {
    expect(await settle({ ...creditInvoice, lineItems: [{ label: "Website", amount: 1 }] })).toBe(true);
    expect(tx.clientCredit.upsert).not.toHaveBeenCalled();
  });
});

describe("getOrCreateCheckout", () => {
  const invoice = {
    ...creditInvoice,
    amount: 50000,
    description: "Paket Kredit",
    tripayRef: "OLD" as string | null,
    paymentUrl: "https://old" as string | null,
    client: { phone: null, businessName: "Toko", user: { name: "Budi", email: "b@example.com" } },
  };
  const opts = { method: "QRIS2", returnUrl: "https://r", callbackUrl: "https://c", validDays: 1 };

  beforeEach(() => {
    vi.mocked(createTransaction).mockResolvedValue({ reference: "NEW", checkout_url: "https://new", status: "UNPAID", expired_time: 1 });
  });

  it("memakai link lama selama masih aktif atau statusnya tidak terbaca", async () => {
    vi.mocked(getTransaction).mockResolvedValueOnce({ reference: "OLD", status: "UNPAID" });
    expect((await getOrCreateCheckout(invoice, opts)).paymentUrl).toBe("https://old");
    vi.mocked(getTransaction).mockRejectedValueOnce(new Error("timeout"));
    expect((await getOrCreateCheckout(invoice, opts)).paymentUrl).toBe("https://old");
    expect(createTransaction).not.toHaveBeenCalled();
  });

  it("membuat transaksi baru jika yang lama kedaluwarsa", async () => {
    vi.mocked(getTransaction).mockResolvedValue({ reference: "OLD", status: "EXPIRED" });
    expect((await getOrCreateCheckout(invoice, opts)).paymentUrl).toBe("https://new");
    expect(vi.mocked(createTransaction).mock.calls[0][0].merchantRef).toMatch(/^PKG-1-R/);
    expect(prisma.invoice.updateMany.mock.calls[0][0].data).toMatchObject({ tripayRef: "NEW", status: "UNPAID" });
  });

  it("mengirim nama dan harga yang valid untuk paket kredit", async () => {
    await getOrCreateCheckout({ ...invoice, tripayRef: null, paymentUrl: null }, opts);
    expect(vi.mocked(createTransaction).mock.calls[0][0]).toMatchObject({
      merchantRef: "PKG-1",
      orderItems: [{ name: "Paket Kredit", price: 50000, quantity: 1 }],
    });
  });
});
