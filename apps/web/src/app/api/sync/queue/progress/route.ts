// apps/web/src/app/api/sync/queue/progress/route.ts
//
// GET /api/sync/queue/progress — live counters for the dashboard's
// sync (flush) bar. Polled while POST /api/sync/queue/flush is in
// flight; `stale: true` = no run patched recently (crashed/recycled
// process) — the client keeps its own spinner instead of waiting.
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { getFlushProgress, isFlushStale } from "@/lib/flush-progress";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limit = rateLimit(`flush-progress:${session.user.id}`, 240, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const progress = getFlushProgress(session.user.id);
  return NextResponse.json({
    progress,
    stale: isFlushStale(progress, Date.now()),
  });
}
