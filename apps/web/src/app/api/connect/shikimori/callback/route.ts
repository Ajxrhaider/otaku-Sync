// apps/web/src/app/api/connect/shikimori/callback/route.ts
//
// Shikimori OAuth callback — dual purpose (identical contract to the
// AniList/MAL/Simkl callbacks):
//   • SIGNED IN  → link flow: exchange code+PKCE verifier for tokens,
//     resolve the whoami profile, persist the credential, return to
//     the dashboard with ?connected=shikimori (success banner).
//   • SIGNED OUT → sign-in flow: same exchange, then provision the
//     local user/session via lib/oauth-signin.ts AND store the
//     Shikimori token as that user's tracker credential, so a fresh
//     sign-up lands on the dashboard with Shikimori already connected.
//
// CSRF/PKCE: shikimori_oauth_state must echo back AND
// shikimori_oauth_verifier must exist (the PKCE code_verifier matching
// the S256 challenge from /api/connect/shikimori). Cookies are cleared
// only after the check passes. state/verifier/code are never logged —
// booleans only.
//
// Shikimori specifics that shape this route:
//   • Access tokens last ~1 day — both tokens are stored and
//     lib/shikimori-refresh.ts rotates them (retry-once-within-30s is
//     safe for confidential clients, per their OAuth guide).
//   • User-Agent "otaku-sync/1.0" goes on the token exchange AND the
//     whoami lookup — missing/default UAs risk an IP ban.
//   • Token endpoint + API host: shikimori.io (canonical; shikimori.one
//     serves the same guide).
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/auth";
import { upsertTrackerCredential } from "@/lib/trackers";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  exchangeShikimoriCode,
  fetchShikimoriSelf,
  shikimoriConfig,
  shikimoriExpiryDate,
} from "@/lib/shikimori";
import {
  provisionOAuthSession,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/oauth-signin";

export async function GET(request: NextRequest) {
  // Bounded callback hits per IP (30/min) — mirrors AniList/MAL/Simkl:
  // the code+PKCE exchange below hits Shikimori's token endpoint, so
  // the route must not be an unbounded proxy for grinding code values.
  const limit = rateLimit(
    `oauth-cb-shikimori:${clientIp(request.headers)}`,
    30,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts — try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");

  const cookieStore = await cookies();
  const savedState = cookieStore.get("shikimori_oauth_state")?.value;
  const codeVerifier = cookieStore.get("shikimori_oauth_verifier")?.value;

  const session = await auth();
  const signedIn = Boolean(session?.user?.id);

  // Validate integrity of the handoff BEFORE deleting cookies.
  // (Deliberately logs only booleans — never state/verifier values.)
  console.info("[connect/shikimori] handshake check:", {
    hasCode: Boolean(code),
    hasSession: signedIn,
    stateMatches: Boolean(state && savedState && state === savedState),
    hasVerifier: Boolean(codeVerifier),
  });

  if (!code || !state || !savedState || !codeVerifier || state !== savedState) {
    return NextResponse.json(
      { error: "OAuth flow interrupted: state or PKCE validation failed." },
      { status: 400 },
    );
  }

  // If we pass the check, NOW it is safe to delete them.
  cookieStore.delete("shikimori_oauth_state");
  cookieStore.delete("shikimori_oauth_verifier");

  const config = shikimoriConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Configuration block missing core Shikimori system variables." },
      { status: 500 },
    );
  }

  try {
    // ── 1) Exchange the authorization code (+ S256 verifier) ──────────
    const tokens = await exchangeShikimoriCode(code, codeVerifier);

    // ── 2) Resolve the profile (stable id + nickname) ────────────────
    const identity = await fetchShikimoriSelf(tokens.access_token);
    const expiresAt = shikimoriExpiryDate(tokens);

    // ── 3a) SIGNED OUT → sign-in: provision user + session ───────────
    if (!signedIn) {
      const { sessionToken, userId } = await provisionOAuthSession({
        provider: "shikimori",
        providerAccountId: identity.id,
        name: identity.name,
        // Shikimori does not expose an email — synthetic, provider-
        // scoped address (never collides with a real mailbox).
        email: `shikimori-${identity.id}@users.otaku-sync.local`,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        ...(expiresAt
          ? { expiresAt: Math.floor(expiresAt.getTime() / 1000) }
          : {}),
      });

      // Auto-connect: the sign-up account owns this Shikimori token.
      await upsertTrackerCredential({
        userId,
        platform: "shikimori",
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        username: identity.name,
        expiresAt,
      });

      const redirect = NextResponse.redirect(
        new URL("/dashboard?connected=shikimori", request.url),
      );
      redirect.cookies.set(
        sessionCookieName(request.url),
        sessionToken,
        sessionCookieOptions(request.url),
      );
      return redirect;
    }

    // ── 3b) SIGNED IN → link flow ────────────────────────────────────
    await upsertTrackerCredential({
      userId: session!.user!.id,
      platform: "shikimori",
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      username: identity.name,
      expiresAt,
    });

    // Back to the central hub; the query param triggers the banner.
    return NextResponse.redirect(
      new URL("/dashboard?connected=shikimori", request.url),
    );
  } catch (error) {
    // Real cause server-side; generic message to the client (error rule).
    console.error("[connect/shikimori] connection error:", error);
    return NextResponse.json(
      { error: "Could not complete Shikimori connection" },
      { status: 500 },
    );
  }
}
