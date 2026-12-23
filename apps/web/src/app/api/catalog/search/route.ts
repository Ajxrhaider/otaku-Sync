// apps/web/src/app/api/catalog/search/route.ts
//
// GET /api/catalog/search?q=&type= — public-catalog search for the
// /discover page (AniList, no token needed). Auth + per-user rate
// limit; results are cached in-process for 60s by the lib layer, so
// search-as-you-type doesn't burn AniList's ~30 req/min budget.
//
//   200  { items: CatalogItem[] }
//   400  missing/oversized query
//   401  no session
//   429  rate limited
//   502  upstream (AniList) failure — message is safe to display
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { CatalogSearchError, searchCatalog } from "@/lib/catalog/anilist";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    const limit = rateLimit(`catalog-search:${userId}`, 30, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many searches — slow down." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSec) },
        },
      );
    }

    const params = request.nextUrl.searchParams;
    const q = (params.get("q") ?? "").trim();
    if (!q) {
      return NextResponse.json({ error: "q is required" }, { status: 400 });
    }
    if (q.length > 100) {
      return NextResponse.json(
        { error: "q must be 100 characters or fewer" },
        { status: 400 },
      );
    }
    const type = params.get("type") === "manga" ? "manga" : "anime";

    const items = await searchCatalog(q, type);
    return NextResponse.json({ items });
  } catch (err) {
    if (err instanceof CatalogSearchError) {
      // Upstream failure — the message is already human and safe.
      return NextResponse.json({ error: err.message }, { status: 502 });
    }
    console.error("[catalog/search] unexpected:", err);
    return NextResponse.json(
      { error: "Search failed unexpectedly" },
      { status: 500 },
    );
  }
}
