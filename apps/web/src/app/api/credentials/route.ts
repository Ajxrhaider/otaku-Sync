// apps/web/src/app/api/credentials/route.ts
//
// GET /api/credentials — returns the signed-in user's linked trackers as
// [{ platform, username }]. Reads through the unified store (lib/trackers)
// so connections written by either backend (raw or Prisma) appear here —
// previously this route only saw Prisma-written rows while the dashboard
// only saw raw-written rows.
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { disconnectTracker, getConnectedTrackers } from "@/lib/trackers";
import { rateLimit } from "@/lib/rate-limit";

// Platforms this deployment knows how to unlink (the connect flows that
// are fully wired — six OAuth redirects (AniList, MAL, Simkl,
// Shikimori, MangaBaka, AnimeOshi) + Kitsu's and MangaUpdates'
// credential exchanges). Anything else is rejected before touching
// storage.
const ALLOWED_PLATFORMS = new Set([
  "anilist",
  "myanimelist",
  "kitsu",
  "simkl",
  "shikimori",
  "mangabaka",
  "animeoshi",
  "mangaupdates",
]);

export async function GET() {
  try {
    const session = await auth();

    // STRICT GUARD: Stop execution if user is completely logged out.
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Logged out. Please sign in to your account first." },
        { status: 401 },
      );
    }

    const credentials = await getConnectedTrackers(session.user.id);

    return NextResponse.json(credentials);
  } catch (error) {
    // Log details server-side; return a generic body (no internals leaked).
    console.error("[credentials] failed to aggregate tracker state:", error);
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}

/**
 * DELETE /api/credentials — unlink one tracker for the signed-in user.
 * Body: { platform: "anilist" | "myanimelist" }. Idempotent: unlinking a
 * platform that isn't connected answers 200 with the refreshed list.
 */
export async function DELETE(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Bounded per-user unlink rate (destructive-ish action — 10/min).
    const limit = rateLimit(`unlink:${session.user.id}`, 10, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many requests — try again shortly." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSec) },
        },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "JSON body required: { platform }" },
        { status: 400 },
      );
    }

    const platform =
      body && typeof body === "object" && "platform" in body
        ? String((body as { platform: unknown }).platform)
        : "";

    if (!ALLOWED_PLATFORMS.has(platform)) {
      return NextResponse.json(
        {
          error:
            "Unknown platform — expected one of: " +
            [...ALLOWED_PLATFORMS].join(", "),
        },
        { status: 400 },
      );
    }

    await disconnectTracker(session.user.id, platform);

    // Echo the refreshed connection list so clients can update in place.
    const trackers = await getConnectedTrackers(session.user.id);
    return NextResponse.json({ success: true, trackers });
  } catch (error) {
    console.error("[credentials] disconnect failed:", error);
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
