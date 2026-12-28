// apps/web/src/app/api/library/bulk/route.ts
//
// POST /api/library/bulk — bulk canonical updates from the /library
// selection mode: one request applies the same field set (status and/or
// score) to many entries at once. Fan-out is deliberately NOT performed
// here — a selection can touch dozens of entries × several providers,
// which would hammer provider rate limits from one click; the canonical
// record is the source of truth and providers catch up on the next
// import / sync push (the UI says so on success).
//
//   200  { results: [{ entryId, ok, error? }], updated }
//   400  empty id list / bad field for the kind / invalid value / too many
//   401  no session
//   403  cross-origin
//   429  rate limited
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { WATCH_STATUSES } from "@otaku-sync/sync-core";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin } from "@/lib/origin-guard";
import { applyManualEdit, type ManualEdit } from "@/lib/library/store";

export const OPTIONS = () => new NextResponse(null, { status: 204 });

// Bulk ceiling: the selection UI caps at this too — big enough for real
// "select the whole wishlist" flows, small enough that one request can't
// stall a serverless invocation.
const MAX_ENTRIES = 100;

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    // Far tighter than single edits: one bulk request IS many edits.
    const limit = rateLimit(`library-bulk:${userId}`, 6, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many bulk edits — slow down." },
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
      entryIds?: unknown;
      set?: unknown;
    };

    // ── entryIds ────────────────────────────────────────────────────────
    if (
      !Array.isArray(body.entryIds) ||
      body.entryIds.length === 0 ||
      !body.entryIds.every((id) => typeof id === "string" && id)
    ) {
      return NextResponse.json(
        { error: "entryIds must be a non-empty array of entry ids" },
        { status: 400 },
      );
    }
    const ids = [...new Set(body.entryIds as string[])]; // dedupe
    if (ids.length > MAX_ENTRIES) {
      return NextResponse.json(
        { error: `Too many entries — ${MAX_ENTRIES} max per bulk edit` },
        { status: 400 },
      );
    }

    // ── set: same rules as the single-edit route (status/score only —
    //    bulk episode/chapter edits make no sense when titles have
    //    different totals; the per-card steppers own progress).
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
        { error: "set must change at least one field (status/score)" },
        { status: 400 },
      );
    }

    // ── Apply serially (pooler-friendly); one failure never stops the
    //    rest — the response reports per-entry outcomes.
    const results: Array<{ entryId: string; ok: boolean; error?: string }> = [];
    let updated = 0;
    for (const entryId of ids) {
      try {
        const entry = await applyManualEdit(userId, entryId, set);
        if (entry) {
          updated += 1;
          results.push({ entryId, ok: true });
        } else {
          // Not theirs / no such row — never leaks existence beyond ok:false.
          results.push({ entryId, ok: false, error: "not-found" });
        }
      } catch {
        results.push({ entryId, ok: false, error: "storage-error" });
      }
    }

    return NextResponse.json({ results, updated });
  } catch (err) {
    console.error("[library-bulk] unexpected failure:", err);
    return NextResponse.json(
      { error: "Bulk edit failed — try again" },
      { status: 500 },
    );
  }
}
