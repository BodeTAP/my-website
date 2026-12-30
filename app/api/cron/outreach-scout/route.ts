import { NextRequest, NextResponse } from "next/server";
import { getConfig } from "@/lib/runtimeConfig";
import { runScout } from "@/lib/automation/outreach";

export const maxDuration = 60; // several searches per run

// Triggered by the VPS cron (Vercel free has no sub-daily cron).
export async function GET(req: NextRequest) {
  const secret = await getConfig("cron_secret"); // admin setting, else env CRON_SECRET
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runScout());
  } catch (err) {
    console.error("[outreach-scout]", err);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
