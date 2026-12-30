import "server-only";
import { prisma } from "@/lib/prisma";
import { topupCreditsTx } from "@/lib/credits";
import { createTransaction, getTransaction, type TripayItem } from "@/lib/tripay";

type StoredItem = {
  label?: string;
  amount?: number;
  type?: string;
  packageId?: string;
  credits?: number;
  bonusCredit?: number;
};

const toItems = (raw: unknown): StoredItem[] => (Array.isArray(raw) ? (raw as StoredItem[]) : []);

/**
 * Marks an invoice PAID and grants the credits it bought, in one transaction:
 * if the top-up fails the invoice stays unpaid, so a webhook retry or the
 * reconcile cron can finish the job. Returns false when it was already PAID.
 */
export async function settleInvoice(
  invoice: { id: string; invoiceNo: string; clientId: string; lineItems: unknown },
  reference: string,
  paidAt: Date,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.invoice.updateMany({
      where: { id: invoice.id, status: { not: "PAID" } },
      data: { status: "PAID", paidAt },
    });
    if (updated.count === 0) return false;

    const item = toItems(invoice.lineItems).find((i) => i.type === "credit_package");
    if (!item?.packageId) return true;

    // An admin may have reopened an invoice that was already topped up.
    const existing = await tx.creditTransaction.findFirst({
      where: { clientId: invoice.clientId, type: "TOPUP", meta: { path: ["invoiceId"], equals: invoice.id } },
      select: { id: true },
    });
    if (existing) return true;

    const pkg = await tx.creditPackage.findUnique({ where: { id: String(item.packageId) } });
    // Grant what was sold: the snapshot on the invoice wins over later package edits or deletion.
    const credits =
      typeof item.credits === "number"
        ? item.credits + (item.bonusCredit ?? 0)
        : pkg
          ? pkg.credits + pkg.bonusCredit
          : 0;
    if (credits <= 0) {
      console.error(`[Payment] Invoice ${invoice.invoiceNo} lunas tetapi jumlah kreditnya tidak diketahui, tambah manual`);
      return true;
    }

    await topupCreditsTx(tx, invoice.clientId, credits, `Pembelian Paket ${pkg?.name ?? "Kredit"}`, String(item.packageId), {
      invoiceId: invoice.id,
      invoiceNo: invoice.invoiceNo,
      tripayRef: reference,
    });
    return true;
  });
}

type PayableInvoice = {
  id: string;
  invoiceNo: string;
  amount: number;
  description: string | null;
  lineItems: unknown;
  tripayRef: string | null;
  paymentUrl: string | null;
  client: { phone: string | null; businessName: string; user: { name: string | null; email: string } };
};

/** Tripay no longer accepts money on this transaction. Lookup errors count as "still open". */
async function isDead(reference: string): Promise<boolean> {
  try {
    const { status } = await getTransaction(reference);
    return status === "EXPIRED" || status === "FAILED";
  } catch (err) {
    console.error(`[Payment] Status transaksi ${reference} tidak terbaca, memakai link lama:`, err);
    return false;
  }
}

/** Returns the open Tripay checkout for an invoice, creating a new one when there is none or it has died. */
export async function getOrCreateCheckout(
  invoice: PayableInvoice,
  opts: { method: string; returnUrl: string; callbackUrl: string; validDays: number },
): Promise<{ paymentUrl: string; ref: string; payCode?: string }> {
  const hasOld = !!invoice.paymentUrl && !!invoice.tripayRef;
  if (hasOld && !(await isDead(invoice.tripayRef!))) {
    return { paymentUrl: invoice.paymentUrl!, ref: invoice.tripayRef! };
  }

  const items = toItems(invoice.lineItems).filter((i) => i.label);
  const orderItems: TripayItem[] = items.length
    ? items.map((i) => ({ name: i.label!, price: i.amount ?? 0, quantity: 1 }))
    : [{ name: invoice.description ?? "Jasa Pembuatan Website", price: invoice.amount, quantity: 1 }];

  const tx = await createTransaction({
    method: opts.method,
    // The webhook matches on Tripay's own reference; the suffix only keeps merchant_ref unique.
    merchantRef: hasOld ? `${invoice.invoiceNo}-R${Date.now().toString(36).toUpperCase()}` : invoice.invoiceNo,
    amount: invoice.amount,
    customerName: invoice.client.user.name ?? invoice.client.businessName,
    customerEmail: invoice.client.user.email,
    customerPhone: invoice.client.phone ?? undefined,
    orderItems,
    returnUrl: opts.returnUrl,
    callbackUrl: opts.callbackUrl,
    expiredTime: Math.floor(Date.now() / 1000) + opts.validDays * 86_400,
  });

  // Back to UNPAID so the page, reminders and the reconcile cron follow the new transaction.
  await prisma.invoice.updateMany({
    where: { id: invoice.id, status: { not: "PAID" } },
    data: { tripayRef: tx.reference, paymentUrl: tx.checkout_url, status: "UNPAID" },
  });
  return { paymentUrl: tx.checkout_url, ref: tx.reference, payCode: tx.pay_code };
}
