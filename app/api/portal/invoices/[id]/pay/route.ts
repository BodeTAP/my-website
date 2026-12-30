import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getOrCreateCheckout } from "@/lib/invoicePayment";
import { getSiteSettings } from "@/lib/siteSettings";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const session = await auth();
  if (!session?.user?.email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const user = await prisma.user.findUnique({
    where:   { email: session.user.email },
    include: { client: true },
  });
  if (!user?.client) return NextResponse.json({ error: "Klien tidak ditemukan" }, { status: 404 });

  const { id } = await params;
  const settings = await getSiteSettings();
  const siteUrl = settings.brand_site_url || process.env.NEXT_PUBLIC_SITE_URL || "https://mfweb.id";
  const invoice = await prisma.invoice.findUnique({
    where:   { id },
    include: { client: { include: { user: { select: { name: true, email: true } } } } },
  });

  if (!invoice) return NextResponse.json({ error: "Invoice tidak ditemukan" }, { status: 404 });
  if (invoice.clientId !== user.client.id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (invoice.status === "PAID") return NextResponse.json({ error: "Invoice sudah lunas" }, { status: 400 });

  try {
    const checkout = await getOrCreateCheckout(invoice, {
      method:      "QRIS2",
      returnUrl:   `${siteUrl}/portal/invoices?ref=${invoice.invoiceNo}`,
      callbackUrl: `${siteUrl}/api/webhooks/tripay`,
      validDays:   Number.parseInt(settings.invoice_valid_days || "1", 10),
    });
    return NextResponse.json({ paymentUrl: checkout.paymentUrl, ref: checkout.ref });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal membuat transaksi";
    console.error("[Tripay] createTransaction error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
