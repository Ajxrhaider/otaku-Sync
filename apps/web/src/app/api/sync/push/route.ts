// apps/web/src/app/api/sync/push/route.ts
//
// POST /api/sync/push — the multi-platform sync-push endpoint. Accepts a
// sync-core ProgressMutation (the same wire format the offline queue and
// every future surface validate with), dispatches it through the adapter
// registry, and answers with the provider outcome.
//
//   200  provider accepted
//   400  invalid mutation / bad external id / no fields set
//   401  no session
//   403  not connected (or provider rejected the stored token)
//   404  media not found on that platform
//   429  provider throttled (MangaUpdates 412 → surfaced here)
//   501  no adapter for the platform (anidb / anime-planet)
//   502  provider rejected the update
//
// Security: session cookie + origin guard + per-user rate limit (same
// posture as POST /api/sync); provider response bodies are logged server-
// side and never echoed (see lib/sync-push.ts).
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { parseMutation } from "@otaku-sync/sync-core";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin, syncCorsHeaders } from "@/lib/origin-guard";
import { pushMutation } from "@/lib/sync-push";

// Handle browser pre-flight requests (required for extension fetches).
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

    // Bounded request rate per user (mirror of POST /api/sync): 30 pushes/min.
    const limit = rateLimit(`sync-push:${session.user.id}`, 30, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many sync requests — slow down." },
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

    // Scope (optional): "platform" (default — one provider, back-compat)
    // or "all" — after the provider accepts, the update enters the library
    // record and fans out to every other platform the title lives on
    // (hierarchy-aware; see lib/library). Read BEFORE parseMutation, whose
    // schema strips unknown keys.
    let scope: "platform" | "all" = "platform";
    if (payload && typeof payload === "object" && "scope" in payload) {
      const raw = (payload as { scope?: unknown }).scope;
      if (raw !== "platform" && raw !== "all") {
        return NextResponse.json(
          { error: 'scope must be "platform" or "all"' },
          { status: 400, headers: syncCorsHeaders },
        );
      }
      scope = raw;
    }

    // Boundary validation — throws a ZodError with human-readable issues.
    let mutation;
    try {
      mutation = parseMutation(payload);
    } catch (err) {
      const issues =
        err && typeof err === "object" && "issues" in err
          ? (err as { issues: unknown }).issues
          : undefined;
      return NextResponse.json(
        { error: "Mutation failed validation", issues },
        { status: 400, headers: syncCorsHeaders },
      );
    }

    const outcome = await pushMutation(session.user.id, mutation);

    // scope:"all" — record it and fan out. Best-effort by design: the
    // provider already accepted (that's the 200/4xx above); library or
    // fan-out problems are reported in `sync`, never as a new failure.
    let sync: Record<string, unknown> | undefined;
    if (scope === "all") {
      try {
        const { loadHierarchyPrefs, ingestProgress } =
          await import("@/lib/library/store");
        const { fanOutEntry } = await import("@/lib/library/fanout");
        const prefs = await loadHierarchyPrefs(session.user.id);
        const ingested = outcome.ok
          ? await ingestProgress(session.user.id, mutation, prefs)
          : null;
        let fanout: unknown[] = [];
        if (ingested) {
          const { prisma } = await import("@otaku-sync/db");
          const entry = await prisma.libraryEntry.findUnique({
            where: { id: ingested.entryId },
          });
          if (entry) {
            fanout = await fanOutEntry(session.user.id, entry, {
              except: mutation.platform,
            });
          }
        }
        sync = { ingested, fanout };
      } catch (err) {
        console.warn("[sync-push] scope=all library sync failed:", err);
        sync = { error: "Library sync unavailable" };
      }
    }

    return NextResponse.json(
      outcome.ok
        ? {
            success: true,
            platform: mutation.platform,
            externalId: mutation.externalId,
            appliedAt: outcome.result?.appliedAt,
            remoteId: outcome.result?.remoteId,
            ...(sync ? { sync } : {}),
          }
        : { success: false, error: outcome.error },
      { status: outcome.httpStatus, headers: syncCorsHeaders },
    );
  } catch (error) {
    console.error(
      `[sync-push] unexpected failure (req ${request.headers.get("x-request-id") ?? "?"}):`,
      error,
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: syncCorsHeaders },
    );
  }
}
