import { after } from "next/server";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getOrCreateCheckout } from "@/lib/invoicePayment";
import { rateLimit, getClientIP } from "@/lib/rateLimit";
import { sendWA, waMsg, normalizePhone } from "@/lib/whatsapp";
import { getSiteSettings } from "@/lib/siteSettings";

type Params = { params: Promise<{ invoiceNo: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const ip = getClientIP(req);
  const rl = await rateLimit(`pay:${ip}`, 5, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Terlalu banyak permintaan. Coba lagi." }, { status: 429 });
  }

  const { invoiceNo } = await params;
  const decoded = decodeURIComponent(invoiceNo);
  const settings = await getSiteSettings();
  const siteUrl = settings.brand_site_url || process.env.NEXT_PUBLIC_SITE_URL || "https://mfweb.id";

  // Payment method is required
  let method = "QRIS2";
  let methodName = "QRIS";
  try {
    const body = await req.json() as { method?: string; methodName?: string };
    if (body.method) method = body.method;
    if (body.methodName) methodName = body.methodName;
  } catch { /* no body = use default */ }

  const invoice = await prisma.invoice.findUnique({
    where:   { invoiceNo: decoded },
    include: { client: { include: { user: { select: { name: true, email: true } } } } },
  });

  if (!invoice) return NextResponse.json({ error: "Invoice tidak ditemukan" }, { status: 404 });
  if (invoice.status === "PAID") return NextResponse.json({ error: "Invoice sudah lunas" }, { status: 400 });

  try {
    const checkout = await getOrCreateCheckout(invoice, {
      method,
      returnUrl:   `${siteUrl}/bayar/${encodeURIComponent(invoice.invoiceNo)}`,
      callbackUrl: `${siteUrl}/api/webhooks/tripay`,
      validDays:   Number.parseInt(settings.invoice_valid_days || "1", 10),
    });

    // Also re-sent for an existing checkout so the client has the link handy
    const phone = invoice.client.phone;
    const name  = invoice.client.user.name ?? invoice.client.businessName;
    if (phone) {
      after(async () => {
        await sendWA(
          normalizePhone(phone),
          waMsg.paymentInitiated(name, invoice.invoiceNo, invoice.amount, methodName, checkout.paymentUrl, checkout.payCode),
        );
      });
    }

    return NextResponse.json({ paymentUrl: checkout.paymentUrl });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal membuat transaksi";
    console.error("[Tripay Public Pay] error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
