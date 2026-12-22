// apps/web/src/app/api/library/import/route.ts
//
// POST /api/library/import — pull the user's ENTIRE library from every
// connected platform (or a subset) and merge it into the record under the
// hierarchy policy. Heavy: 5 imports/min per user; platforms run serially
// and one failure never aborts the rest (per-platform outcomes echo why).
//
//   200  { outcomes: [{ platform, fetched, ingested, conflicts, error? }] }
//   400  bad body / unknown platform
//   401  no session
//   403  cross-origin
//   429  rate limited
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { PLATFORMS } from "@otaku-sync/sync-core";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin, syncCorsHeaders } from "@/lib/origin-guard";
import { runImport, IMPORTABLE_PLATFORMS } from "@/lib/library/import";
import { LibraryStoreError } from "@/lib/library/store";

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

    const limit = rateLimit(`library-import:${session.user.id}`, 5, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Imports are limited to 5 per minute — try again shortly." },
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

    let payload: unknown = {};
    try {
      payload = await request.json();
    } catch {
      payload = {};
    }

    let platforms: string[] | undefined;
    if (payload && typeof payload === "object") {
      const raw = (payload as { platforms?: unknown }).platforms;
      if (raw !== undefined) {
        if (!Array.isArray(raw) || raw.some((p) => typeof p !== "string")) {
          return NextResponse.json(
            { error: "platforms must be an array of platform ids" },
            { status: 400, headers: syncCorsHeaders },
          );
        }
        const known = new Set<string>(PLATFORMS);
        const bad = raw.filter((p) => !known.has(p));
        if (bad.length > 0) {
          return NextResponse.json(
            { error: `Unknown platform(s): ${bad.join(", ")}` },
            { status: 400, headers: syncCorsHeaders },
          );
        }
        platforms = raw as string[];
      }
    }

    const outcomes = await runImport(session.user.id, { platforms });
    return NextResponse.json(
      { outcomes, importable: IMPORTABLE_PLATFORMS },
      { headers: syncCorsHeaders },
    );
  } catch (err) {
    if (err instanceof LibraryStoreError) {
      return NextResponse.json(
        { error: err.message, degraded: true },
        { status: 503, headers: syncCorsHeaders },
      );
    }
    console.error("[library/import] unexpected failure:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: syncCorsHeaders },
    );
  }
}
