import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { buildInvoicePdf, invoicePdfInclude } from "@/lib/invoicePdf";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const isAdmin = (session.user as { role?: string })?.role === "ADMIN";

  const invoice = await prisma.invoice.findUnique({
    where: { id },
    include: invoicePdfInclude,
  });

  if (!invoice) return NextResponse.json({ error: "Invoice tidak ditemukan." }, { status: 404 });

  if (!isAdmin) {
    const userEmail = session.user?.email;
    if (!userEmail) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const user = await prisma.user.findUnique({
      where: { email: userEmail },
      include: { client: true },
    });
    if (!user?.client || user.client.id !== invoice.clientId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const buffer = Buffer.from(await buildInvoicePdf(invoice));

  return new Response(buffer, {
    headers: {
      "Content-Type":        "application/pdf",
      "Content-Disposition": `attachment; filename="Invoice-${invoice.invoiceNo}.pdf"`,
      "Content-Length":      String(buffer.length),
    },
  });
}
