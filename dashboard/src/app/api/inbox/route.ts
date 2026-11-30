import { NextResponse } from "next/server";
import { loadInbox } from "@/lib/inbox";
import { REPLY_COLUMNS, type Reply } from "@/lib/replies";
import { requestZone } from "@/lib/request-zone";
import { getOwner } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Today in the viewer's zone (the dash_tz cookie, else Asia/Karachi). */
async function viewerToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: await requestZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

// GET /api/inbox — SS's authorizations and alerts from SSA, RMI and MBL, and
// the WhatsApp replies due today or late (dashboard_replies).
export async function GET() {
  const owner = await getOwner();
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const today = await viewerToday();
  const [sections, replies] = await Promise.all([
    loadInbox(owner.supabase),
    owner.supabase
      .from("dashboard_replies")
      .select(REPLY_COLUMNS)
      .eq("done", false)
      .lte("due", today)
      .order("due")
      .order("created_at")
      .limit(50)
      .then(({ data }) => (data ?? []) as Reply[]),
  ]);
  return NextResponse.json({ sections, replies, today }, { headers: { "Cache-Control": "no-store" } });
}
