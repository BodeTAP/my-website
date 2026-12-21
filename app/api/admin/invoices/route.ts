import { NextResponse, after } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { requireApiPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { sendInvoiceCreatedEmail, validateEmailConfig } from "@/lib/email";
import { createNotification } from "@/lib/notifications";
import { sendWA, sendWADocument } from "@/lib/whatsapp";
import { buildInvoicePdf, invoicePdfInclude } from "@/lib/invoicePdf";
import { getConfig } from "@/lib/runtimeConfig";
import { getSiteSettings, renderSettingTemplate, isWaNotifyEnabled } from "@/lib/siteSettings";

export async function POST(req: Request) {
  if (await requireAdmin()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const denied = await requireApiPermission("invoices");
  if (denied) return denied;

  const { clientId, invoiceNo, description, amount, lineItems, dueDate, whatsappMsg: customWaMsg } = await req.json();
  const settings = await getSiteSettings();

  if (!clientId || !invoiceNo?.trim() || !amount) {
    return NextResponse.json({ error: "Klien, nomor invoice, dan jumlah wajib diisi." }, { status: 400 });
  }

  const amountNum = Math.round(Number(amount));
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return NextResponse.json({ error: "Jumlah tagihan harus berupa angka positif." }, { status: 400 });
  }

  // Only allow alphanumeric, hyphens, and dots — blocks any special chars in headers/PDF
  if (!/^[A-Z0-9\-\.]{3,30}$/i.test(invoiceNo.trim())) {
    return NextResponse.json({ error: "Nomor invoice hanya boleh mengandung huruf, angka, dan tanda hubung." }, { status: 400 });
  }

  const existing = await prisma.invoice.findUnique({ where: { invoiceNo: invoiceNo.trim() } });
  if (existing) {
    return NextResponse.json({ error: "Nomor invoice sudah digunakan." }, { status: 409 });
  }

  const invoice = await prisma.invoice.create({
    data: {
      clientId,
      invoiceNo: invoiceNo.trim(),
      description: description?.trim() || null,
      amount: amountNum,
      lineItems: Array.isArray(lineItems) ? lineItems : [],
      dueDate: dueDate ? new Date(dueDate) : new Date(Date.now() + Number.parseInt(settings.invoice_valid_days || "7", 10) * 24 * 60 * 60 * 1000),
      whatsappMsg: customWaMsg?.trim() || null,
      status: "UNPAID",
    },
    include: { client: { include: { user: { select: { name: true, email: true } } } } },
  });

  const clientEmail = invoice.client.user.email;
  const clientName  = invoice.client.user.name ?? invoice.client.businessName;
  const clientPhone = invoice.client.phone;
  const rpAmount    = `Rp ${invoice.amount.toLocaleString("id-ID")}`;

  // Pre-flight checks — detect config issues before after()
  const emailConfig = validateEmailConfig();
  const warnings: string[] = [];

  if (!clientPhone) {
    warnings.push("Klien tidak memiliki nomor WhatsApp — notifikasi WA dilewati.");
  }
  if (!emailConfig.valid) {
    warnings.push(`Notifikasi email dilewati: ${emailConfig.error}`);
  }

  // In-app notification (synchronous, fast)
  createNotification(
    invoice.clientId,
    "INVOICE_NEW",
    "Invoice Baru Diterbitkan",
    `Invoice ${invoice.invoiceNo} sebesar ${rpAmount} telah diterbitkan. Silakan cek halaman invoice.`,
    "/portal/invoices",
  ).catch((e) => console.error("[Notif] invoice create:", e));

  // Email + WA — run after response via after()
  after(async () => {
    // Email
    if (emailConfig.valid && clientEmail) {
      try {
        await sendInvoiceCreatedEmail(clientEmail, clientName, invoice.invoiceNo, invoice.amount, invoice.dueDate);
        console.log(`[Email] Invoice ${invoice.invoiceNo} terkirim ke ${clientEmail}`);
      } catch (e) {
        console.error(`[Email] Invoice ${invoice.invoiceNo} GAGAL:`, e);
      }
    }

    // WhatsApp
    if (clientPhone && isWaNotifyEnabled(settings, "wa_notify_invoice_new")) {
      const payUrl = `${settings.brand_site_url}/bayar/${invoice.invoiceNo}`;
      const dueLabel = invoice.dueDate
        ? new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric" }).format(invoice.dueDate)
        : "-";
      const msg = settings.template_wa_invoice_new
        ? renderSettingTemplate(settings.template_wa_invoice_new, {
            brandName: settings.brand_name,
            clientName,
            invoiceNo: invoice.invoiceNo,
            amount: `Rp ${invoice.amount.toLocaleString("id-ID")}`,
            dueDate: dueLabel,
            paymentUrl: payUrl,
          })
        : `Halo ${clientName}! Invoice ${invoice.invoiceNo} sebesar Rp ${invoice.amount.toLocaleString("id-ID")} telah diterbitkan. Bayar di: ${payUrl}\n\n_${settings.brand_name}_`;
      const sent = await sendWA(clientPhone, msg);
      if (!sent) {
        console.error(`[WA] Invoice ${invoice.invoiceNo}: gagal kirim ke ${clientPhone}`);
      } else if ((await getConfig("wa_provider")) === "gateway") {
        // The gateway can attach files (Fonnte path here is text-only): follow up with the PDF itself.
        try {
          const full = await prisma.invoice.findUnique({ where: { id: invoice.id }, include: invoicePdfInclude });
          if (full) {
            await sendWADocument(clientPhone, { bytes: await buildInvoicePdf(full), filename: `Invoice-${invoice.invoiceNo}.pdf` });
          }
        } catch (err) {
          console.error(`[WA] Invoice ${invoice.invoiceNo}: PDF gagal dikirim`, err);
        }
      }
    }
  });

  return NextResponse.json(
    { ...invoice, warnings: warnings.length > 0 ? warnings : undefined },
    { status: 201 }
  );
}
