// apps/web/src/app/api/library/remove/route.ts
//
// POST /api/library/remove — delete one title from the record (states
// cascade in the schema). Ownership is enforced inside removeEntry via
// deleteMany({ id, userId }) — a foreign id reports 404, never a delete.
//
//   200  { removed: true }
//   400  missing entryId
//   401  no session
//   403  cross-origin
//   404  no such entry for this user
//   429  rate limited
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin } from "@/lib/origin-guard";
import { LibraryStoreError, removeEntry } from "@/lib/library/store";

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

    const limit = rateLimit(`library-remove:${userId}`, 30, 60_000);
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
    const entryId = (payload as { entryId?: unknown } | null)?.entryId;
    if (typeof entryId !== "string" || !entryId) {
      return NextResponse.json(
        { error: "entryId is required" },
        { status: 400 },
      );
    }

    const removed = await removeEntry(userId, entryId);
    if (!removed) {
      return NextResponse.json({ error: "No such entry" }, { status: 404 });
    }
    return NextResponse.json({ removed: true });
  } catch (err) {
    if (err instanceof LibraryStoreError) {
      return NextResponse.json(
        { error: err.message, degraded: true },
        { status: 503 },
      );
    }
    console.error("[library/remove] unexpected failure:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
