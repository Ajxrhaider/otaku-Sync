// apps/web/src/app/api/library/add/route.ts
//
// POST /api/library/add — add a title from the /discover catalog into
// your library. Validates the payload with the pure parser (nothing
// untrusted reaches Prisma), then ingests with existingBehavior:
// "keep" — if you already track the title, the route reports the
// existing entry instead of letting the fresh catalog snapshot's
// progressAt=now win the newest-first merge and clobber real progress.
//
// A fresh add is created with status "planned" and provenance platform
// "anilist" (the search source). fanOut is intentionally empty for
// creates: the only platform id we hold is AniList's own, and fanout
// never pushes a platform its own value — cross-platform push happens
// once the title gains ids on your other lists (normal imports do that).
//
//   200  { created: true,  entryId, fanout: [] }
//   200  { created: false, entryId }        already in your library
//   400  invalid payload
//   401  no session
//   403  cross-origin
//   429  rate limited
//   503  library storage not migrated yet
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin } from "@/lib/origin-guard";
import { parseCatalogAdd } from "@/lib/catalog/add";
import {
  LibraryStoreError,
  ingestItem,
  loadHierarchyPrefs,
} from "@/lib/library/store";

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

    const limit = rateLimit(`library-add:${userId}`, 20, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many adds — slow down." },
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

    const parsed = parseCatalogAdd(payload);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const prefs = await loadHierarchyPrefs(userId);
    const result = await ingestItem(userId, parsed.item, prefs, {
      existingBehavior: "keep",
    });

    return NextResponse.json({
      created: result.created,
      entryId: result.entryId,
      fanout: [],
    });
  } catch (err) {
    if (err instanceof LibraryStoreError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    console.error("[library/add] unexpected:", err);
    return NextResponse.json(
      { error: "Add failed unexpectedly" },
      { status: 500 },
    );
  }
}
