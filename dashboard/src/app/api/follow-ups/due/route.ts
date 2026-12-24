import { NextResponse } from "next/server";
import { askDueInErp } from "@/lib/follow-ups-server";

// Vercel's daily job (vercel.json, 05:00 UTC = 08:00 Riyadh): alerts the RMI
// ERP people whose follow-up is due. No sign-in (proxy.ts): it takes nothing,
// tells nothing about the tasks, and Task Hub lets each alert go only once, so
// calling it again does nothing. With CRON_SECRET set, only Vercel may call it.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const failed = await askDueInErp();
    return NextResponse.json({ ok: failed === 0 }, { status: failed ? 500 : 200 });
  } catch (e) {
    console.error("Follow-ups due:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
