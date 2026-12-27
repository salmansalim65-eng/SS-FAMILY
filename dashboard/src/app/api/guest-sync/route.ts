import { NextResponse } from "next/server";
import { syncGuests } from "@/lib/guest-sync";

// Called every 3 minutes by SS Family's pg_cron. No sign-in (proxy.ts): it takes
// nothing, tells nothing about the guests, and the database lets one run start
// per minute, so calling it more often does nothing.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { failed } = await syncGuests();
    return NextResponse.json({ ok: failed === 0 }, { status: failed ? 500 : 200 });
  } catch (e) {
    console.error("Guest sync:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
