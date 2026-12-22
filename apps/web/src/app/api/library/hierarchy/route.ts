// apps/web/src/app/api/library/hierarchy/route.ts
//
// POST /api/library/hierarchy — save the user's OWN authority order for
// anime or manga (most-correct first). The whole point of the hierarchy
// feature: shipped defaults are MAL-first, but every user decides what
// "more correct" means to them. Order is normalized on read (unknown
// platforms dropped, omitted defaults appended), so a partial order is fine.
//
//   200  { hierarchy } — the resolved effective order
//   400  bad kind / non-string entries / unknown platforms
//   401  no session
//   403  cross-origin
//   429  rate limited
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { PLATFORMS, resolveHierarchy } from "@otaku-sync/sync-core";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin, syncCorsHeaders } from "@/lib/origin-guard";
import { LibraryStoreError, saveHierarchyPrefs } from "@/lib/library/store";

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

    const limit = rateLimit(`library-hierarchy:${session.user.id}`, 10, 60_000);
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
    const body = (payload ?? {}) as { kind?: unknown; order?: unknown };
    if (body.kind !== "anime" && body.kind !== "manga") {
      return NextResponse.json(
        { error: 'kind must be "anime" or "manga"' },
        { status: 400, headers: syncCorsHeaders },
      );
    }
    if (
      !Array.isArray(body.order) ||
      body.order.some((p) => typeof p !== "string")
    ) {
      return NextResponse.json(
        { error: "order must be an array of platform ids" },
        { status: 400, headers: syncCorsHeaders },
      );
    }
    const known = new Set<string>(PLATFORMS);
    const bad = (body.order as string[]).filter((p) => !known.has(p));
    if (bad.length > 0) {
      return NextResponse.json(
        { error: `Unknown platform(s): ${bad.join(", ")}` },
        { status: 400, headers: syncCorsHeaders },
      );
    }

    const kind = body.kind;
    const order = body.order as string[];
    await saveHierarchyPrefs(session.user.id, kind, order);
    return NextResponse.json(
      { hierarchy: resolveHierarchy(kind, order) },
      { headers: syncCorsHeaders },
    );
  } catch (err) {
    if (err instanceof LibraryStoreError) {
      return NextResponse.json(
        { error: err.message, degraded: true },
        { status: 503, headers: syncCorsHeaders },
      );
    }
    console.error("[library/hierarchy] unexpected failure:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: syncCorsHeaders },
    );
  }
}
