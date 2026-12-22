// apps/web/src/app/api/connect/animeoshi/callback/route.ts
//
// AnimeOshi OAuth callback — dual purpose (identical contract to the
// other OAuth callbacks):
//   • SIGNED IN  → link flow: exchange code+PKCE verifier for tokens,
//     resolve the /external/profile identity, persist the credential,
//     return to the dashboard with ?connected=animeoshi.
//   • SIGNED OUT → sign-in flow: same exchange, then provision the
//     local user/session via lib/oauth-signin.ts AND store the
//     AnimeOshi token as that user's tracker credential, so a fresh
//     sign-up lands on the dashboard with AnimeOshi already connected.
//
// CSRF/PKCE: animeoshi_oauth_state must echo back AND
// animeoshi_oauth_verifier must exist (the PKCE code_verifier matching
// the S256 challenge from /api/connect/animeoshi). Cookies are cleared
// only after the check passes. state/verifier/code are never logged —
// booleans only.
//
// AnimeOshi specifics that shape this route:
//   • Public client — the exchange sends client_id + verifier only
//     (no secret exists; see lib/animeoshi.ts).
//   • No scope parameter anywhere in the flow.
//   • Access-token lifetime unpublished — both tokens are stored and
//     lib/animeoshi-refresh.ts rotates on 401/known-expiry.
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/auth";
import { upsertTrackerCredential } from "@/lib/trackers";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  exchangeAnimeoshiCode,
  fetchAnimeoshiSelf,
  animeoshiConfig,
  animeoshiExpiryDate,
} from "@/lib/animeoshi";
import {
  provisionOAuthSession,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/oauth-signin";

export async function GET(request: NextRequest) {
  // Bounded callback hits per IP (30/min) — mirrors the other OAuth
  // callbacks: the code+PKCE exchange hits AnimeOshi's token endpoint,
  // so the route must not be an unbounded proxy for grinding codes.
  const limit = rateLimit(
    `oauth-cb-animeoshi:${clientIp(request.headers)}`,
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
  const savedState = cookieStore.get("animeoshi_oauth_state")?.value;
  const codeVerifier = cookieStore.get("animeoshi_oauth_verifier")?.value;

  const session = await auth();
  const signedIn = Boolean(session?.user?.id);

  // Validate integrity of the handoff BEFORE deleting cookies.
  // (Deliberately logs only booleans — never state/verifier values.)
  console.info("[connect/animeoshi] handshake check:", {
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
  cookieStore.delete("animeoshi_oauth_state");
  cookieStore.delete("animeoshi_oauth_verifier");

  const config = animeoshiConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Configuration block missing core AnimeOshi system variables." },
      { status: 500 },
    );
  }

  try {
    // ── 1) Exchange the authorization code (+ S256 verifier) ──────────
    const tokens = await exchangeAnimeoshiCode(code, codeVerifier);

    // ── 2) Resolve the profile (username = stable account key) ───────
    const identity = await fetchAnimeoshiSelf(tokens.access_token);
    const expiresAt = animeoshiExpiryDate(tokens);

    // ── 3a) SIGNED OUT → sign-in: provision user + session ───────────
    if (!signedIn) {
      const { sessionToken, userId } = await provisionOAuthSession({
        provider: "animeoshi",
        providerAccountId: identity.id,
        name: identity.name,
        // AnimeOshi's profile exposes no email — synthetic,
        // provider-scoped address (never collides with a real mailbox).
        email: `animeoshi-${identity.id}@users.otaku-sync.local`,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        ...(expiresAt
          ? { expiresAt: Math.floor(expiresAt.getTime() / 1000) }
          : {}),
      });

      // Auto-connect: the sign-up account owns this AnimeOshi token.
      await upsertTrackerCredential({
        userId,
        platform: "animeoshi",
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        username: identity.name,
        expiresAt,
      });

      const redirect = NextResponse.redirect(
        new URL("/dashboard?connected=animeoshi", request.url),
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
      platform: "animeoshi",
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      username: identity.name,
      expiresAt,
    });

    // Back to the central hub; the query param triggers the banner.
    return NextResponse.redirect(
      new URL("/dashboard?connected=animeoshi", request.url),
    );
  } catch (error) {
    // Real cause server-side; generic message to the client (error rule).
    console.error("[connect/animeoshi] connection error:", error);
    return NextResponse.json(
      { error: "Could not complete AnimeOshi connection" },
      { status: 500 },
    );
  }
}
