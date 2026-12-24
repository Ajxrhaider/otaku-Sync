// apps/web/src/app/api/sync/queue/flush/route.ts
//
// POST /api/sync/queue/flush — the offline queue's missing exit door:
// drain the reconciled queue through the SAME dispatcher the live push
// route uses (lib/sync-push), one merged write per title, and drop only
// the groups that landed — failures stay queued for the next attempt.
//
//   200  { flushed, kept, outcomes: [{ platform, externalId, ok, … }] }
//   401  no session
//   403  cross-origin
//   429  rate limited (10 flushes/min — each one fans out to providers)
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin } from "@/lib/origin-guard";
import {
  flushPlan,
  listResolved,
  queueLength,
  removeGroup,
} from "@/lib/sync-queue";
import { pushMutation } from "@/lib/sync-push";
import {
  finishFlushProgress,
  patchFlushProgress,
  startFlushProgress,
} from "@/lib/flush-progress";

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    const limit = rateLimit(`queue-flush:${userId}`, 10, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many flushes — retry shortly." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSec) },
        },
      );
    }

    if (!isTrustedOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin request rejected" },
        { status: 403 },
      );
    }

    const before = queueLength(userId);
    if (before === 0) {
      return NextResponse.json({ flushed: 0, kept: 0, outcomes: [] });
    }

    // One merged mutation per title — never push raw N conflicting edits.
    const plan = flushPlan(listResolved(userId), new Date().toISOString());

    // Live counters for the dashboard's sync bar (in-memory; the page
    // polls GET /api/sync/queue/progress while this POST runs).
    startFlushProgress(userId, plan.length);

    const outcomes: Array<{
      platform: string;
      externalId: string;
      ok: boolean;
      httpStatus: number;
      error?: string;
    }> = [];
    try {
      let okCount = 0;
      let failedCount = 0;
      for (const mutation of plan) {
        const outcome = await pushMutation(userId, mutation);
        if (outcome.ok) okCount += 1;
        else failedCount += 1;
        outcomes.push({
          platform: mutation.platform,
          externalId: mutation.externalId,
          ok: outcome.ok,
          httpStatus: outcome.httpStatus,
          ...(outcome.ok ? {} : { error: outcome.error }),
        });
        patchFlushProgress(userId, {
          done: okCount + failedCount,
          ok: okCount,
          failed: failedCount,
          currentPlatform: mutation.platform,
        });
        // Success → drop every queued mutation for that title; failure →
        // keep them so the user can retry after fixing the cause.
        if (outcome.ok) {
          removeGroup(
            userId,
            mutation.platform,
            mutation.externalId,
            mutation.kind,
          );
        }
      }
    } finally {
      finishFlushProgress(userId);
    }

    const flushed = outcomes.filter((o) => o.ok).length;
    return NextResponse.json({
      flushed,
      kept: queueLength(userId),
      outcomes,
    });
  } catch (error) {
    console.error("[queue/flush] unexpected failure:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
