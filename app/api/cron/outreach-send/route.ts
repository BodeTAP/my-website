import { NextRequest, NextResponse } from "next/server";
import { getConfig } from "@/lib/runtimeConfig";
import { runSendOne } from "@/lib/automation/outreach";

// Triggered by the VPS cron every ~5 min; sends at most one opener per call.
export async function GET(req: NextRequest) {
  const secret = await getConfig("cron_secret"); // admin setting, else env CRON_SECRET
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runSendOne());
  } catch (err) {
    console.error("[outreach-send]", err);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
