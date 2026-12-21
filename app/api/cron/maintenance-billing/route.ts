import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendWA } from "@/lib/whatsapp";
import { getAdminPhone, getSiteSettings, renderSettingTemplate } from "@/lib/siteSettings";

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const overdue = await prisma.subscription.findMany({
    where: {
      status: "ACTIVE",
      nextBillingDate: { lt: new Date() },
    },
    include: {
      client: true,
      package: true,
    },
  });

  if (overdue.length === 0) {
    return NextResponse.json({ message: "No overdue subscriptions" });
  }

  const settings = await getSiteSettings();
  const adminPhone = getAdminPhone(settings);
  if (!adminPhone) return NextResponse.json({ error: "Admin phone not set" }, { status: 500 });

  const list = overdue
    .map((s) => `- ${s.client.businessName} (${s.package.name}) - next: ${s.nextBillingDate.toLocaleDateString("id-ID")}`)
    .join("\n");
  const message = settings.template_admin_notification
    ? renderSettingTemplate(settings.template_admin_notification, {
        brandName: settings.brand_name,
        eventName: "Maintenance billing overdue",
        details: `${overdue.length} langganan belum di-generate invoice:\n${list}`,
        count: overdue.length,
      })
    : `Peringatan: ${overdue.length} langganan belum di-generate invoice:\n${list}`;

  after(async () => {
    await sendWA(adminPhone, message);
  });

  console.log(`[Maintenance-Billing] ${overdue.length} overdue subscriptions:\n${list}`);

  return NextResponse.json({ alerted: overdue.length });
}
