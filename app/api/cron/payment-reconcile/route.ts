import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { settleInvoice } from "@/lib/invoicePayment";
import { getTransaction } from "@/lib/tripay";
import { sendWA, waMsg } from "@/lib/whatsapp";
import { subHours } from "date-fns";
import { after } from "next/server";
import { getSiteSettings, getAdminPhone, isWaNotifyEnabled } from "@/lib/siteSettings";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization");
  if (!secret || authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const threshold = subHours(new Date(), 1);
  const invoices = await prisma.invoice.findMany({
    where: {
      status: "UNPAID",
      tripayRef: { not: null },
      createdAt: { lt: threshold },
    },
    include: {
      client: { include: { user: true } },
    },
  });

  let reconciledCount = 0;

  for (const inv of invoices) {
    try {
      console.log(`[RECONCILE] Checking invoice ${inv.invoiceNo} (Ref: ${inv.tripayRef})`);
      const tripayTx = await getTransaction(inv.tripayRef!);

      if (tripayTx.status === "PAID") {
        // False when the Tripay webhook settled it first: skip to avoid duplicate notifications.
        const settled = await settleInvoice(
          inv,
          inv.tripayRef!,
          tripayTx.paid_at ? new Date(tripayTx.paid_at * 1000) : new Date(),
        );
        if (!settled) continue;

        reconciledCount++;

        after(async () => {
          const settings = await getSiteSettings();
          const adminPhone = getAdminPhone(settings);
          if (adminPhone && isWaNotifyEnabled(settings, "wa_notify_payment_paid_admin")) {
            await sendWA(adminPhone, `⚠️ Reconciliation: Invoice ${inv.invoiceNo} ditandai LUNAS (webhook missed)`);
          }
          if (inv.client.phone && isWaNotifyEnabled(settings, "wa_notify_payment_paid_client")) {
            await sendWA(
              inv.client.phone,
              waMsg.paymentPaid(
                inv.client.user.name || "Klien",
                inv.invoiceNo,
                inv.amount,
                "Tripay (Reconciled)"
              )
            );
          }
        });
      }
    } catch (err) {
      console.error(`[RECONCILE] Error checking invoice ${inv.invoiceNo}:`, err);
    }
  }

  return NextResponse.json({ reconciled: reconciledCount });
}
