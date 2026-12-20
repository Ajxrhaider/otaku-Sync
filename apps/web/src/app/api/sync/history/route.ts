// apps/web/src/app/api/sync/history/route.ts
//
// GET /api/sync/history — the 10 most recent SyncActivity rows for the
// signed-in user (drives the dashboard's Sync Audit Trail feed refresh).
// The query itself lives in lib/sync-history.ts so the server component and
// this route share one implementation.
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSyncHistory } from "@/lib/sync-history";

export async function GET() {
  const session = await auth();

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const history = await getSyncHistory(session.user.id);
    return NextResponse.json(history);
  } catch {
    // Details already logged inside getSyncHistory; never echo internals.
    return NextResponse.json(
      { error: "Failed to pull history logs" },
      { status: 500 },
    );
  }
}
