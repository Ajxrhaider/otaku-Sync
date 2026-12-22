// apps/web/src/app/api/library/resolve/route.ts
//
// POST /api/library/resolve — the ask-user conflict resolver. The library
// merge escalates when neither recency nor the hierarchy can decide (both
// platforms unranked); the UI shows both snapshots and asks "which is more
// correct?". This endpoint pins the winner as the entry's custom hierarchy,
// adopts its snapshot, clears the flag, and fans the choice out.
//
//   200  { entry, fanout: [...] }
//   400  missing/invalid body
//   401  no session
//   403  cross-origin
//   404  no such entry for this user, or that platform has no snapshot
//   429  rate limited
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin, syncCorsHeaders } from "@/lib/origin-guard";
import { applyUserChoice, LibraryStoreError } from "@/lib/library/store";
import { fanOutEntry } from "@/lib/library/fanout";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: syncCorsHeaders });
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: syncCorsHeaders },
      );
    }

    const limit = rateLimit(`library-resolve:${session.user.id}`, 30, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many requests — slow down." },
        {
          status: 429,
          headers: {
            ...syncCorsHeaders,
            "Retry-After": String(limit.retryAfterSec),
          },
        },
      );
    }

    if (!isTrustedOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin request rejected" },
        { status: 403, headers: syncCorsHeaders },
      );
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400, headers: syncCorsHeaders },
      );
    }
    const body = (payload ?? {}) as { entryId?: unknown; platform?: unknown };
    if (typeof body.entryId !== "string" || !body.entryId) {
      return NextResponse.json(
        { error: "entryId is required" },
        { status: 400, headers: syncCorsHeaders },
      );
    }
    if (typeof body.platform !== "string" || !body.platform) {
      return NextResponse.json(
        { error: "platform is required" },
        { status: 400, headers: syncCorsHeaders },
      );
    }

    const entry = await applyUserChoice(
      session.user.id,
      body.entryId,
      body.platform,
    );
    if (!entry) {
      return NextResponse.json(
        { error: "No such entry (or it has no snapshot for that platform)" },
        { status: 404, headers: syncCorsHeaders },
      );
    }

    // The chosen platform now defines the record — push it to the others.
    let fanout: Awaited<ReturnType<typeof fanOutEntry>> = [];
    try {
      fanout = await fanOutEntry(session.user.id, entry, {
        except: body.platform,
      });
    } catch (err) {
      console.warn("[library/resolve] fan-out failed:", err);
    }

    return NextResponse.json({ entry, fanout }, { headers: syncCorsHeaders });
  } catch (err) {
    if (err instanceof LibraryStoreError) {
      return NextResponse.json(
        { error: err.message, degraded: true },
        { status: 503, headers: syncCorsHeaders },
      );
    }
    console.error("[library/resolve] unexpected failure:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: syncCorsHeaders },
    );
  }
}
