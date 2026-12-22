// apps/web/src/app/api/credentials/test/route.ts
//
// POST /api/credentials/test — "Test connection" for one linked tracker.
// Body: { platform: "anilist" | "myanimelist" | "kitsu" | "simkl" | "shikimori" | "mangabaka" | "animeoshi" | "mangaupdates" }.
//
// Verifies the STORED access token by asking the provider who it belongs
// to (AniList GraphQL `Viewer`, MAL `/users/me`, Kitsu `users?filter[self]`,
// Simkl `users/settings`, Shikimori `/api/users/whoami` — rotates the
// ~1-day token through lib/shikimori-refresh.ts first — MangaBaka
// `auth/oauth2/userinfo` (the API's own token validator; rotates through
// lib/mangabaka-refresh.ts), AnimeOshi `external/profile` (401 → rotate
// once and retry — the provider publishes no token lifetime) and
// MangaUpdates `/account/profile`, whose shared session dies when the
// member logs out of the website), so a revoked or expired token is
// surfaced in Settings instead of failing silently on the next sync.
// Never echoes the token or raw provider payloads — only
// { ok, username } or a generic error. Rate-limited 10/min/user;
// provider calls carry an 8s timeout so a hanging provider can't pin a
// lambda.
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { getAccessToken } from "@/lib/trackers";
import { rateLimit } from "@/lib/rate-limit";

// Same allowlist as DELETE /api/credentials — only wired flows exist.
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

// Provider fetch timeout (AbortSignal.timeout is Node 18+).
const PROVIDER_TIMEOUT_MS = 8_000;

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Bounded per-user probe rate (external API calls — 10/min).
    const limit = rateLimit(`conn-test:${session.user.id}`, 10, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many connection tests — try again shortly." },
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

    // Stored token (raw-first read — lib/trackers.ts).
    const token = await getAccessToken(session.user.id, platform);
    if (!token) {
      return NextResponse.json(
        { ok: false, error: "Not connected — link this tracker first." },
        { status: 404 },
      );
    }

    // ── Provider "who am I" probes ────────────────────────────────
    if (platform === "mangaupdates") {
      // Raw session JWT — MU has no refresh grant (re-login needs the
      // password, which we never store), so a dead shared session is
      // surfaced here as "rejected" → the user reconnects via the form.
      const { fetchMangaupdatesSelf } = await import("@/lib/mangaupdates");
      try {
        const identity = await fetchMangaupdatesSelf(token);
        return NextResponse.json({ ok: true, username: identity.name });
      } catch {
        return NextResponse.json(
          { ok: false, error: "MangaUpdates rejected the stored session." },
          { status: 502 },
        );
      }
    }

    if (platform === "animeoshi") {
      // MALSync-reference semantics: the provider publishes no token
      // lifetime, so the stored token is trusted until the API says
      // otherwise — a 401/403 rotates the refresh token ONCE and the
      // profile is retried before reporting failure.
      const { getValidAnimeoshiToken, rotateAnimeoshiToken } =
        await import("@/lib/animeoshi-refresh");
      const { fetchAnimeoshiSelf, AnimeoshiAuthError } =
        await import("@/lib/animeoshi");
      let freshToken = await getValidAnimeoshiToken(session.user.id);
      if (!freshToken) {
        return NextResponse.json(
          { ok: false, error: "AnimeOshi connection not active." },
          { status: 404 },
        );
      }
      try {
        let identity;
        try {
          identity = await fetchAnimeoshiSelf(freshToken);
        } catch (error) {
          if (!(error instanceof AnimeoshiAuthError)) throw error;
          freshToken = await rotateAnimeoshiToken(session.user.id);
          if (!freshToken) {
            return NextResponse.json(
              { ok: false, error: "AnimeOshi connection not active." },
              { status: 404 },
            );
          }
          identity = await fetchAnimeoshiSelf(freshToken);
        }
        return NextResponse.json({ ok: true, username: identity.name });
      } catch {
        return NextResponse.json(
          { ok: false, error: "AnimeOshi rejected the stored token." },
          { status: 502 },
        );
      }
    }

    if (platform === "mangabaka") {
      // Read-through refresh FIRST (access tokens last 7 days — a raw
      // probe would 502 on older accounts), then userinfo: the exact
      // endpoint MangaBaka uses to VALIDATE tokens (openid scope), so
      // this probe is authoritative by construction. The refresh
      // module never resends a retired refresh token (revoke rule).
      const { getValidMangabakaToken } =
        await import("@/lib/mangabaka-refresh");
      const { fetchMangabakaSelf } = await import("@/lib/mangabaka");
      const freshToken = await getValidMangabakaToken(session.user.id);
      if (!freshToken) {
        return NextResponse.json(
          { ok: false, error: "MangaBaka connection not active." },
          { status: 404 },
        );
      }
      try {
        const identity = await fetchMangabakaSelf(freshToken);
        return NextResponse.json({ ok: true, username: identity.name });
      } catch {
        return NextResponse.json(
          { ok: false, error: "MangaBaka rejected the stored token." },
          { status: 502 },
        );
      }
    }

    if (platform === "shikimori") {
      // Read-through refresh FIRST (access tokens last ~1 day — a raw
      // probe would 502 on every account older than a day), then the
      // same whoami helper the connect route uses, with the mandatory
      // User-Agent header (see lib/shikimori.ts).
      const { getValidShikimoriToken } =
        await import("@/lib/shikimori-refresh");
      const { fetchShikimoriSelf } = await import("@/lib/shikimori");
      const freshToken = await getValidShikimoriToken(session.user.id);
      if (!freshToken) {
        return NextResponse.json(
          { ok: false, error: "Shikimori connection not active." },
          { status: 404 },
        );
      }
      try {
        const identity = await fetchShikimoriSelf(freshToken);
        return NextResponse.json({ ok: true, username: identity.name });
      } catch {
        return NextResponse.json(
          { ok: false, error: "Shikimori rejected the stored token." },
          { status: 502 },
        );
      }
    }

    if (platform === "simkl") {
      // Same helper the connect route uses, so a token that connects
      // also tests green (and vice versa).
      const { fetchSimklSelf } = await import("@/lib/simkl");
      try {
        const identity = await fetchSimklSelf(token);
        return NextResponse.json({ ok: true, username: identity.name });
      } catch {
        return NextResponse.json(
          { ok: false, error: "Simkl rejected the stored token." },
          { status: 502 },
        );
      }
    }

    if (platform === "kitsu") {
      // JSON:API self lookup — same helper the connect route uses, so a
      // token that connects also tests green (and vice versa).
      const { fetchKitsuSelf } = await import("@/lib/kitsu");
      try {
        const identity = await fetchKitsuSelf(token);
        return NextResponse.json({ ok: true, username: identity.name });
      } catch {
        return NextResponse.json(
          { ok: false, error: "Kitsu rejected the stored token." },
          { status: 502 },
        );
      }
    }

    if (platform === "anilist") {
      const res = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ query: "{ Viewer { id name } }" }),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
      const data = await res.json().catch(() => null);
      const viewer = data?.data?.Viewer;
      if (!res.ok || !viewer?.name) {
        // Token revoked/expired or provider error — generic message only.
        return NextResponse.json(
          { ok: false, error: "AniList rejected the stored token." },
          { status: 502 },
        );
      }
      return NextResponse.json({ ok: true, username: String(viewer.name) });
    }

    // platform === "myanimelist"
    const res = await fetch("https://api.myanimelist.net/v2/users/me", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: "MyAnimeList rejected the stored token." },
        { status: 502 },
      );
    }
    const me = await res.json().catch(() => null);
    return NextResponse.json({
      ok: true,
      username: String(me?.name ?? ""),
    });
  } catch (error) {
    // Timeouts land here too (AbortSignal.timeout throws TimeoutError).
    console.error(
      `[credentials/test] unexpected failure (req ${request.headers.get("x-request-id") ?? "?"}):`,
      error,
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
