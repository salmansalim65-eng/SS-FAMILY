import { NextResponse } from "next/server";
import { computeMatrix } from "@/lib/matrix";
import { getOwner } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// GET /api/matrix — the group matrix: every company's heads in its own currencies.
// Runs on the server so each project's Supabase keys stay out of the browser.
export async function GET() {
  const owner = await getOwner();
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const columns = await computeMatrix();
  return NextResponse.json(
    { columns, updatedAt: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
