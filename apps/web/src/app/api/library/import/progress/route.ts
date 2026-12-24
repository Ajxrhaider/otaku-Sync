// apps/web/src/app/api/library/import/progress/route.ts
//
// GET /api/library/import/progress — live counters for the import bar.
// The library page polls this (auth'd, in-memory read) while its long
// POST /api/library/import is in flight. `stale: true` means no run has
// patched recently (crashed/recycled process) — the client keeps its
// indeterminate bar instead of waiting forever.
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { getImportProgress, isStale } from "@/lib/library/progress";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Polling endpoint — generous but bounded (2/s per user).
  const limit = rateLimit(`import-progress:${session.user.id}`, 240, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const progress = getImportProgress(session.user.id);
  return NextResponse.json({
    progress,
    stale: isStale(progress, Date.now()),
  });
}
