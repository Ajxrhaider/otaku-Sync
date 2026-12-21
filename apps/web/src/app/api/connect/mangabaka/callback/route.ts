// apps/web/src/app/api/connect/mangabaka/callback/route.ts
//
// MangaBaka OAuth callback — dual purpose (identical contract to the
// AniList/MAL/Simkl/Shikimori callbacks):
//   • SIGNED IN  → link flow: exchange code+PKCE verifier for tokens,
//     resolve the userinfo profile, persist the credential, return to
//     the dashboard with ?connected=mangabaka (success banner).
//   • SIGNED OUT → sign-in flow: same exchange, then provision the
//     local user/session via lib/oauth-signin.ts AND store the
//     MangaBaka token as that user's tracker credential, so a fresh
//     sign-up lands on the dashboard with MangaBaka already connected.
//
// CSRF/PKCE: mangabaka_oauth_state must echo back AND
// mangabaka_oauth_verifier must exist (the PKCE code_verifier matching
// the S256 challenge from /api/connect/mangabaka). Cookies are cleared
// only after the check passes. state/verifier/code are never logged —
// booleans only.
//
// MangaBaka specifics that shape this route:
//   • Refresh tokens ROTATE and retired-token reuse revokes the whole
//     grant — both tokens are stored and lib/mangabaka-refresh.ts
//     handles rotation with conditional persistence (7-day access).
//   • The userinfo call doubles as token validation (openid scope).
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/auth";
import { upsertTrackerCredential } from "@/lib/trackers";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  exchangeMangabakaCode,
  fetchMangabakaSelf,
  mangabakaConfig,
  mangabakaExpiryDate,
} from "@/lib/mangabaka";
import {
  provisionOAuthSession,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/oauth-signin";

export async function GET(request: NextRequest) {
  // Bounded callback hits per IP (30/min) — mirrors the other OAuth
  // callbacks: the code+PKCE exchange below hits MangaBaka's token
  // endpoint, so the route must not be an unbounded proxy for grinding
  // code values.
  const limit = rateLimit(
    `oauth-cb-mangabaka:${clientIp(request.headers)}`,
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
  const savedState = cookieStore.get("mangabaka_oauth_state")?.value;
  const codeVerifier = cookieStore.get("mangabaka_oauth_verifier")?.value;

  const session = await auth();
  const signedIn = Boolean(session?.user?.id);

  // Validate integrity of the handoff BEFORE deleting cookies.
  // (Deliberately logs only booleans — never state/verifier values.)
  console.info("[connect/mangabaka] handshake check:", {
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
  cookieStore.delete("mangabaka_oauth_state");
  cookieStore.delete("mangabaka_oauth_verifier");

  const config = mangabakaConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Configuration block missing core MangaBaka system variables." },
      { status: 500 },
    );
  }

  try {
    // ── 1) Exchange the authorization code (+ S256 verifier) ──────────
    const tokens = await exchangeMangabakaCode(code, codeVerifier);

    // ── 2) Resolve the profile (stable sub + display name) ───────────
    const identity = await fetchMangabakaSelf(tokens.access_token);
    const expiresAt = mangabakaExpiryDate(tokens);

    // ── 3a) SIGNED OUT → sign-in: provision user + session ───────────
    if (!signedIn) {
      const { sessionToken, userId } = await provisionOAuthSession({
        provider: "mangabaka",
        providerAccountId: identity.id,
        name: identity.name,
        // MangaBaka's userinfo exposes no email — synthetic,
        // provider-scoped address (never collides with a real mailbox).
        email: `mangabaka-${identity.id}@users.otaku-sync.local`,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        ...(expiresAt
          ? { expiresAt: Math.floor(expiresAt.getTime() / 1000) }
          : {}),
      });

      // Auto-connect: the sign-up account owns this MangaBaka token.
      await upsertTrackerCredential({
        userId,
        platform: "mangabaka",
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        username: identity.name,
        expiresAt,
      });

      const redirect = NextResponse.redirect(
        new URL("/dashboard?connected=mangabaka", request.url),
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
      platform: "mangabaka",
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      username: identity.name,
      expiresAt,
    });

    // Back to the central hub; the query param triggers the banner.
    return NextResponse.redirect(
      new URL("/dashboard?connected=mangabaka", request.url),
    );
  } catch (error) {
    // Real cause server-side; generic message to the client (error rule).
    console.error("[connect/mangabaka] connection error:", error);
    return NextResponse.json(
      { error: "Could not complete MangaBaka connection" },
      { status: 500 },
    );
  }
}
