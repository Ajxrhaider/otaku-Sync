// apps/web/src/app/api/library/route.ts
//
// GET /api/library — the service's record of what the user is watching and
// reading: every LibraryEntry with its per-platform snapshots, plus the
// resolved hierarchies (defaults ← user preference ← left as-is; entries
// carry their own overrides). Session-gated.
//
//   200  { entries, hierarchies: { anime, manga }, degraded? }
//   401  no session
//   503  library storage not provisioned yet (pre-migration deployments)
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { resolveHierarchy } from "@otaku-sync/sync-core";
import { syncCorsHeaders } from "@/lib/origin-guard";
import {
  LibraryStoreError,
  getLibrary,
  loadHierarchyPrefs,
} from "@/lib/library/store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: syncCorsHeaders },
      );
    }

    const [entries, prefs] = await Promise.all([
      getLibrary(session.user.id),
      loadHierarchyPrefs(session.user.id),
    ]);

    return NextResponse.json(
      {
        entries,
        hierarchies: {
          anime: resolveHierarchy("anime", prefs.anime),
          manga: resolveHierarchy("manga", prefs.manga),
        },
        preferences: prefs,
      },
      { headers: syncCorsHeaders },
    );
  } catch (err) {
    if (err instanceof LibraryStoreError) {
      return NextResponse.json(
        { error: err.message, degraded: true },
        { status: 503, headers: syncCorsHeaders },
      );
    }
    console.error("[library] GET unexpected failure:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: syncCorsHeaders },
    );
  }
}
