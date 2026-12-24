// apps/web/src/app/api/library/update/route.ts
//
// POST /api/library/update — manual correction of the record from the
// /library edit form. Overwrites the given canonical fields, stamps the
// human as the source (progressSource "web", progressAt = now so the next
// import's newest-wins rule respects it), clears a pending decision, and
// fans the new truth out to every mapped platform.
//
//   200  { entry, fanout }
//   400  empty set / wrong field for the kind / bad value
//   401  no session
//   403  cross-origin
//   404  no such entry for this user
//   429  rate limited
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { WATCH_STATUSES } from "@otaku-sync/sync-core";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin } from "@/lib/origin-guard";
import {
  LibraryStoreError,
  applyManualEdit,
  type ManualEdit,
} from "@/lib/library/store";
import { fanOutEntry } from "@/lib/library/fanout";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    const limit = rateLimit(`library-update:${userId}`, 30, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many requests — slow down." },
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

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const body = (payload ?? {}) as {
      entryId?: unknown;
      kind?: unknown;
      set?: unknown;
    };
    if (typeof body.entryId !== "string" || !body.entryId) {
      return NextResponse.json(
        { error: "entryId is required" },
        { status: 400 },
      );
    }
    if (body.kind !== "anime" && body.kind !== "manga") {
      return NextResponse.json(
        { error: 'kind must be "anime" or "manga"' },
        { status: 400 },
      );
    }
    const raw = (body.set ?? {}) as Record<string, unknown>;
    const set: ManualEdit = {};
    if (raw.status !== undefined) {
      if (
        typeof raw.status !== "string" ||
        !WATCH_STATUSES.includes(raw.status as never)
      ) {
        return NextResponse.json({ error: "invalid status" }, { status: 400 });
      }
      set.status = raw.status;
    }
    for (const field of ["episode", "chapter", "volume"] as const) {
      const v = raw[field];
      if (v === undefined) continue;
      if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
        return NextResponse.json(
          { error: `${field} must be a non-negative integer` },
          { status: 400 },
        );
      }
      set[field] = v;
    }
    if (raw.score !== undefined) {
      if (
        typeof raw.score !== "number" ||
        !Number.isFinite(raw.score) ||
        raw.score < 0 ||
        raw.score > 10
      ) {
        return NextResponse.json(
          { error: "score must be a number between 0 and 10" },
          { status: 400 },
        );
      }
      set.score = raw.score;
    }
    if (Object.keys(set).length === 0) {
      return NextResponse.json(
        { error: "set must change at least one field" },
        { status: 400 },
      );
    }
    // Kind sanity: anime tracks episodes, manga chapters/volumes.
    if (
      body.kind === "anime" &&
      (set.chapter !== undefined || set.volume !== undefined)
    ) {
      return NextResponse.json(
        { error: "anime entries cannot set chapter/volume" },
        { status: 400 },
      );
    }
    if (body.kind === "manga" && set.episode !== undefined) {
      return NextResponse.json(
        { error: "manga entries cannot set episode" },
        { status: 400 },
      );
    }

    const entry = await applyManualEdit(userId, body.entryId, set);
    if (!entry) {
      return NextResponse.json({ error: "No such entry" }, { status: 404 });
    }

    // Source is "web" (not a platform), so fan-out reaches every mapped
    // provider — the manual truth becomes their truth too.
    let fanout: Awaited<ReturnType<typeof fanOutEntry>> = [];
    try {
      fanout = await fanOutEntry(userId, entry);
    } catch (err) {
      console.warn("[library/update] fan-out failed:", err);
    }

    return NextResponse.json({ entry, fanout });
  } catch (err) {
    if (err instanceof LibraryStoreError) {
      return NextResponse.json(
        { error: err.message, degraded: true },
        { status: 503 },
      );
    }
    console.error("[library/update] unexpected failure:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
