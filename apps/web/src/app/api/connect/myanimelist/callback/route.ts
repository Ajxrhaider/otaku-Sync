// apps/web/src/app/api/connect/myanimelist/callback/route.ts
//
// MyAnimeList OAuth callback — dual purpose (mirrors the AniList flow):
//   • SIGNED IN  → link flow: exchange code+PKCE verifier for tokens,
//     resolve the @me profile, persist the credential, return to the
//     dashboard with ?connected=myanimelist (success banner).
//   • SIGNED OUT → sign-in flow: same exchange, then provision the local
//     user/session via lib/oauth-signin.ts AND store the MAL token as
//     that user's tracker credential, so a fresh sign-up lands on the
//     dashboard with MyAnimeList already connected.
//
// CSRF/PKCE: mal_oauth_state must echo back AND mal_oauth_verifier must
// exist (it is the PKCE code_verifier matching the code_challenge sent by
// /api/connect/myanimelist). Cookies are cleared only after the check
// passes. state/verifier/code values are never logged — booleans only.
//
// Writes go through the unified upsert (lib/trackers.ts) so the row lands
// in whichever backend the deployment has — this callback used to write
// Prisma-only, which broke raw-table-only deployments.
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/auth";
import { upsertTrackerCredential } from "@/lib/trackers";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  provisionOAuthSession,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/oauth-signin";

export async function GET(request: NextRequest) {
  // Bounded callback hits per IP (30/min) — mirrors the AniList callback:
  // the code+PKCE exchange below hits MAL's token endpoint, so the route
  // must not be an unbounded proxy for grinding code values. One callback
  // per real sign-in/connect keeps humans miles under the limit.
  const limit = rateLimit(
    `oauth-cb-mal:${clientIp(request.headers)}`,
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
  const savedState = cookieStore.get("mal_oauth_state")?.value;
  const codeVerifier = cookieStore.get("mal_oauth_verifier")?.value;

  const session = await auth();
  const signedIn = Boolean(session?.user?.id);

  // Validate integrity of the handoff BEFORE deleting cookies.
  // (Deliberately logs only booleans — never state/verifier values.)
  console.info("[connect/myanimelist] handshake check:", {
    hasCode: Boolean(code),
    hasSession: signedIn,
    stateMatches: Boolean(state && savedState && state === savedState),
    hasVerifier: Boolean(codeVerifier),
  });

  if (!code || !state || !savedState || !codeVerifier || state !== savedState) {
    return NextResponse.json(
      {
        error: "OAuth flow interrupted: state or PKCE validation failed.",
      },
      { status: 400 },
    );
  }

  // If we pass the check, NOW it is safe to delete them.
  cookieStore.delete("mal_oauth_state");
  cookieStore.delete("mal_oauth_verifier");

  const clientId = process.env.MAL_CLIENT_ID;
  const clientSecret = process.env.MAL_CLIENT_SECRET;
  const redirectUri = process.env.MAL_REDIRECT_URI;

  try {
    // ── 1) Exchange the authorization code (+ PKCE verifier) ───────────
    const tokenResponse = await fetch(
      "https://myanimelist.net/v1/oauth2/token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: clientId!,
          client_secret: clientSecret || "", // Required for web applications on MAL
          grant_type: "authorization_code",
          code,
          code_verifier: codeVerifier, // Matches code_challenge exactly
          redirect_uri: redirectUri!,
        }),
      },
    );

    if (!tokenResponse.ok) {
      const errorPayload = await tokenResponse.text();
      // Provider payload is safe server-side, never returned to the client.
      console.error(
        "[connect/myanimelist] token exchange failed:",
        errorPayload,
      );
      return NextResponse.json(
        { error: "Could not complete MyAnimeList sign-in." },
        { status: 502 },
      );
    }

    const tokens = await tokenResponse.json();

    // ── 2) Resolve the MAL profile (stable id + display name) ──────────
    const identityResponse = await fetch(
      "https://api.myanimelist.net/v2/users/@me",
      {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
        },
      },
    );

    if (!identityResponse.ok) {
      console.error(
        "[connect/myanimelist] @me lookup failed:",
        identityResponse.status,
      );
      return NextResponse.json(
        { error: "Could not read your MyAnimeList profile." },
        { status: 502 },
      );
    }

    const malUserData = await identityResponse.json();
    const malAccountId = malUserData.id != null ? String(malUserData.id) : null;
    const malUsername: string = malUserData.name || "Unknown User";
    const expiresAt = tokens.expires_in
      ? new Date(Date.now() + tokens.expires_in * 1000)
      : null;

    // ── 3a) SIGNED OUT → sign-in: provision user + session ─────────────
    if (!signedIn) {
      if (!malAccountId) {
        throw new Error("MAL account id missing from @me response");
      }
      const { sessionToken, userId } = await provisionOAuthSession({
        provider: "myanimelist",
        providerAccountId: malAccountId,
        name: malUsername,
        // MAL does not expose an email — synthetic, provider-scoped
        // address (never collides with a real mailbox or a Google user).
        email: `mal-${malAccountId}@users.otaku-sync.local`,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        ...(expiresAt
          ? { expiresAt: Math.floor(expiresAt.getTime() / 1000) }
          : {}),
      });

      // Auto-connect: the sign-up account owns this MAL token.
      await upsertTrackerCredential({
        userId,
        platform: "myanimelist",
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        username: malUsername,
        expiresAt,
      });

      const redirect = NextResponse.redirect(
        new URL("/dashboard?connected=myanimelist", request.url),
      );
      redirect.cookies.set(
        sessionCookieName(request.url),
        sessionToken,
        sessionCookieOptions(request.url),
      );
      return redirect;
    }

    // ── 3b) SIGNED IN → link flow (original behaviour) ─────────────────
    await upsertTrackerCredential({
      userId: session!.user!.id,
      platform: "myanimelist",
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      username: malUsername,
      expiresAt,
    });

    // Back to the central hub; the query param triggers the banner.
    return NextResponse.redirect(
      new URL("/dashboard?connected=myanimelist", request.url),
    );
  } catch (error) {
    // Real cause server-side; generic message to the client (error rule).
    console.error("[connect/myanimelist] connection error:", error);
    return NextResponse.json(
      { error: "Could not complete MyAnimeList connection" },
      { status: 500 },
    );
  }
}
