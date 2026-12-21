// apps/web/src/app/api/sync/route.ts
//
// POST /api/sync — accepts a webhook-style progress payload (as sent by the
// browser extension simulator on the dashboard), resolves the media id
// through the mapping table, and pushes the episode update to AniList.
//
// Security notes:
//   * Source platform is matched against a strict allowlist before any SQL
//     identifier is built (this route previously interpolated raw user input
//     into the query — SQL injection, now fixed).
//   * State-changing requests must come from our own origin (defense in
//     depth on top of the session cookie's SameSite=Lax default).
//   * Internal error details are logged server-side, never echoed to the
//     client (the old `error.message` passthrough leaked internals).
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@otaku-sync/db";
import { getAccessToken } from "@/lib/trackers";
import { findAnimeMappingByPlatform } from "@/lib/mapping-resolver";
import { rateLimit } from "@/lib/rate-limit";

// Helper for CORS headers. `*` is acceptable here because the route
// requires a session cookie (SameSite=Lax → never sent cross-site) and we
// never set Access-Control-Allow-Credentials.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

// Handle browser pre-flight requests (required for extension fetches).
export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders });
}

/**
 * Origin guard for state-changing requests. Browsers always send Origin on
 * cross-origin POSTs; we accept: same-origin, extension origins, and
 * non-browser clients (no Origin header at all).
 */
function isTrustedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // curl / server-to-server

  // 1) Same-origin: compare against the URL the request actually arrived
  //    on. Works even when NEXT_PUBLIC_APP_URL is unset or the app sits
  //    behind a reverse proxy that rewrites the public origin — without
  //    this fallback every browser POST 403'd in those setups.
  try {
    if (new URL(origin).origin === new URL(request.url).origin) return true;
  } catch {
    // fall through
  }

  // 2) Configured public origin (NEXT_PUBLIC_APP_URL), when present.
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      if (new URL(origin).origin === new URL(appUrl).origin) return true;
    } catch {
      // fall through
    }
  }

  // Browser extensions run under chrome-extension:// / moz-extension://.
  return /^(chrome|moz|ms)-extension:\/\//.test(origin);
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();

    // Auth check: only signed-in users may trigger syncs.
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: corsHeaders },
      );
    }

    // Bounded request rate per user (voix-style limits): 30 pushes/minute —
    // protects the mapping DB and AniList quota from runaway clients.
    const limit = rateLimit(`sync:${session.user.id}`, 30, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many sync requests — slow down." },
        {
          status: 429,
          headers: {
            ...corsHeaders,
            "Retry-After": String(limit.retryAfterSec),
          },
        },
      );
    }

    if (!isTrustedOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin request rejected" },
        { status: 403, headers: corsHeaders },
      );
    }

    const body = await request.json();
    const { sourcePlatform, sourceId, episode } = body;

    // Validate input: strict types + ranges before touching the database.
    if (
      typeof sourcePlatform !== "string" ||
      !Number.isInteger(sourceId) ||
      sourceId <= 0 ||
      !Number.isInteger(episode) ||
      episode <= 0 ||
      episode > 100000
    ) {
      return NextResponse.json(
        { error: "Missing or invalid required fields" },
        { status: 400, headers: corsHeaders },
      );
    }

    // Mapping lookup (allowlisted platform → column, raw-first with Prisma
    // fallback — see lib/mapping-resolver.ts).
    const mapping = await findAnimeMappingByPlatform(sourcePlatform, sourceId);

    if (!mapping?.anilistId) {
      return NextResponse.json(
        { error: "Anime not found in mapping database" },
        { status: 404, headers: corsHeaders },
      );
    }

    const anilistId = mapping.anilistId;

    // Stored AniList token (unified raw/Prisma read — lib/trackers.ts).
    const accessToken = await getAccessToken(session.user.id, "anilist");
    if (!accessToken) {
      return NextResponse.json(
        { error: "AniList account not connected" },
        { status: 403, headers: corsHeaders },
      );
    }

    // AniList GraphQL mutation: bump progress and set status to CURRENT.
    const anilistMutation = `
      mutation ($mediaId: Int, $progress: Int, $status: MediaListStatus) {
        SaveMediaListEntry (mediaId: $mediaId, progress: $progress, status: $status) {
          id
          status
          progress
        }
      }
    `;

    const anilistResponse = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query: anilistMutation,
        variables: {
          mediaId: anilistId,
          progress: episode,
          status: "CURRENT",
        },
      }),
    });

    const anilistData = await anilistResponse.json();

    if (!anilistResponse.ok || anilistData.errors) {
      // Provider rejected the push — log details, return a generic error.
      console.error("[sync] AniList mutation rejected:", anilistData);
      return NextResponse.json(
        { error: "AniList rejected the progress update" },
        { status: 502, headers: corsHeaders },
      );
    }

    // Record the activity so the dashboard's audit feed shows real data.
    // Best-effort: a missing SyncActivity table must not fail the sync.
    try {
      const previous = Math.max(0, episode - 1);
      await prisma.syncActivity.create({
        data: {
          userId: session.user.id,
          title: mapping.title ?? `Anime #${anilistId}`,
          platform: "anilist",
          action: "PUSHED_UPDATE",
          fromEpisode: previous,
          toEpisode: episode,
        },
      });
    } catch (err) {
      console.warn("[sync] could not record SyncActivity row:", err);
    }

    return NextResponse.json(
      { success: true, data: anilistData.data },
      { status: 200, headers: corsHeaders },
    );
  } catch (error) {
    // Never echo internals to the client — log them for operators instead.
    // The x-request-id header (set by middleware) correlates this log line
    // with what the client received.
    console.error(
      `[sync] unexpected failure (req ${request.headers.get("x-request-id") ?? "?"}):`,
      error,
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: corsHeaders },
    );
  }
}
