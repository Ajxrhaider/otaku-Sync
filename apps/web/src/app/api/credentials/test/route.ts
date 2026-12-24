// apps/web/src/app/api/credentials/test/route.ts
//
// POST /api/credentials/test — "Test connection" for one linked tracker.
// Body: { platform: "anilist" | "myanimelist" | "kitsu" | "simkl" | "shikimori" | "mangabaka" | "mangaupdates" }.
//
// Verifies the STORED access token by asking the provider who it belongs
// to (AniList GraphQL `Viewer`, MAL `/users/@me` — rotates the token
// through lib/mal-refresh.ts first, because MAL access tokens expire and
// a raw probe lies about healthy links, Kitsu `users?filter[self]`,
// Simkl `users/settings`, Shikimori `/api/users/whoami` — rotates the
// ~1-day token through lib/shikimori-refresh.ts first — MangaBaka
// `auth/oauth2/userinfo` (the API's own token validator; rotates through
// lib/mangabaka-refresh.ts) and MangaUpdates `/account/profile`, whose
// shared session dies when the member logs out of the website), so a
// revoked or expired token is surfaced in Settings instead of failing
// silently on the next sync. Never echoes the token or raw provider
// payloads — only { ok, username } or a generic error. Rate-limited
// 10/min/user; provider calls carry an 8s timeout so a hanging provider
// can't pin a lambda.
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { getAccessToken } from "@/lib/trackers";
import { rateLimit } from "@/lib/rate-limit";
import { isNetworkError, probeFailure } from "@/lib/probe-failure";

// Same allowlist as DELETE /api/credentials — only wired flows exist.
const ALLOWED_PLATFORMS = new Set([
  "anilist",
  "myanimelist",
  "kitsu",
  "simkl",
  "shikimori",
  "mangabaka",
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
      } catch (err) {
        // Network blips must not masquerade as a dead session.
        const f = probeFailure("mangaupdates", { err, noun: "session" });
        return NextResponse.json(
          { ok: false, error: f.error },
          { status: f.status },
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
      } catch (err) {
        const f = probeFailure("mangabaka", { err });
        return NextResponse.json(
          { ok: false, error: f.error },
          { status: f.status },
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
      } catch (err) {
        const f = probeFailure("shikimori", { err });
        return NextResponse.json(
          { ok: false, error: f.error },
          { status: f.status },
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
      } catch (err) {
        const f = probeFailure("simkl", { err });
        return NextResponse.json(
          { ok: false, error: f.error },
          { status: f.status },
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
      } catch (err) {
        const f = probeFailure("kitsu", { err });
        return NextResponse.json(
          { ok: false, error: f.error },
          { status: f.status },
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
      if (!res.ok) {
        // 401/400 = honest rejection; 429/5xx = provider issue, NOT a
        // verdict on the token (probeFailure keeps them apart).
        const f = probeFailure("anilist", { status: res.status });
        return NextResponse.json(
          { ok: false, error: f.error },
          { status: f.status },
        );
      }
      if (!viewer?.name) {
        // 200 without a Viewer = GraphQL-level token rejection.
        return NextResponse.json(
          { ok: false, error: "AniList rejected the stored token." },
          { status: 502 },
        );
      }
      return NextResponse.json({ ok: true, username: String(viewer.name) });
    }

    if (platform === "myanimelist") {
      // Read-through refresh FIRST — MAL access tokens expire, so a raw
      // probe with the stored token 502s on every account older than the
      // token lifetime (this exact branch used to report "MyAnimeList
      // rejected the stored token" for perfectly healthy links; same
      // rule as Shikimori/MangaBaka above). After rotation, a rejection
      // is honest: the link itself is dead → Disconnect → Connect.
      const { getValidMalToken } = await import("@/lib/mal-refresh");
      const freshToken = await getValidMalToken(session.user.id);
      if (!freshToken) {
        return NextResponse.json(
          { ok: false, error: "MyAnimeList connection not active." },
          { status: 404 },
        );
      }
      // MAL v2 has NO /users/me — the current-user path is /users/@me
      // (same URL the connect callback and the importer use). /users/me
      // answers 404, which the UI reported as "token not judged".
      const res = await fetch("https://api.myanimelist.net/v2/users/@me", {
        headers: { Authorization: `Bearer ${freshToken}` },
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
      if (!res.ok) {
        // 401/400 = genuinely refused after rotation (Disconnect →
        // Connect); 429/5xx = MAL unhealthy, token NOT judged.
        const f = probeFailure("myanimelist", { status: res.status });
        return NextResponse.json(
          { ok: false, error: f.error },
          { status: f.status },
        );
      }
      const me = await res.json().catch(() => null);
      return NextResponse.json({
        ok: true,
        username: String(me?.name ?? ""),
      });
    }

    // Unreachable — every allowed platform is handled above.
    return NextResponse.json(
      { error: "Unsupported platform" },
      { status: 400 },
    );
  } catch (error) {
    // Timeouts land here too (AbortSignal.timeout throws TimeoutError).
    console.error(
      `[credentials/test] unexpected failure (req ${request.headers.get("x-request-id") ?? "?"}):`,
      error,
    );
    if (isNetworkError(error)) {
      // DNS blips / provider unreachable — a 500 here looks like an app
      // bug and "rejected" would be a lie; say what actually happened.
      return NextResponse.json(
        {
          ok: false,
          error:
            "Network problem while testing (provider or database unreachable) — nothing was judged about your token. Check connectivity and retry.",
        },
        { status: 502 },
      );
    }
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
