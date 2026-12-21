// apps/web/src/app/api/connect/simkl/callback/route.ts
//
// Simkl OAuth V2 callback — dual purpose (identical contract to the
// AniList/MAL callbacks):
//   • SIGNED IN  → link flow: exchange code+PKCE verifier for tokens,
//     resolve the account profile, persist the credential, return to
//     the dashboard with ?connected=simkl (success banner).
//   • SIGNED OUT → sign-in flow: same exchange, then provision the
//     local user/session via lib/oauth-signin.ts AND store the Simkl
//     token as that user's tracker credential, so a fresh sign-up lands
//     on the dashboard with Simkl already connected.
//
// CSRF/PKCE: simkl_oauth_state must echo back AND simkl_oauth_verifier
// must exist (it is the PKCE code_verifier matching the S256 challenge
// sent by /api/connect/simkl). Cookies are cleared only after the check
// passes. state/verifier/code values are never logged — booleans only.
//
// Simkl specifics that shape this route:
//   • The code is SINGLE-USE and is destroyed even when the exchange
//     fails — any failure here means "restart the flow", never "retry".
//   • V2 tokens: access_token (7 days) + refresh_token (180 days,
//     sliding). Both are stored; lib/simkl-refresh.ts rotates them.
//   • Token endpoint is api.simkl.com (the consent page was simkl.com).
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/auth";
import { upsertTrackerCredential } from "@/lib/trackers";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  exchangeSimklCode,
  fetchSimklSelf,
  simklConfig,
  simklExpiryDate,
} from "@/lib/simkl";
import {
  provisionOAuthSession,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/oauth-signin";

export async function GET(request: NextRequest) {
  // Bounded callback hits per IP (30/min) — mirrors AniList/MAL: the
  // code+PKCE exchange below hits Simkl's token endpoint, so the route
  // must not be an unbounded proxy for grinding code values.
  const limit = rateLimit(
    `oauth-cb-simkl:${clientIp(request.headers)}`,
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
  const savedState = cookieStore.get("simkl_oauth_state")?.value;
  const codeVerifier = cookieStore.get("simkl_oauth_verifier")?.value;

  const session = await auth();
  const signedIn = Boolean(session?.user?.id);

  // Validate integrity of the handoff BEFORE deleting cookies.
  // (Deliberately logs only booleans — never state/verifier values.)
  console.info("[connect/simkl] handshake check:", {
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
  cookieStore.delete("simkl_oauth_state");
  cookieStore.delete("simkl_oauth_verifier");

  const config = simklConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Configuration block missing core Simkl system variables." },
      { status: 500 },
    );
  }

  try {
    // ── 1) Exchange the authorization code (+ S256 verifier) ──────────
    // Single-use code: this either works or the user must re-consent.
    const tokens = await exchangeSimklCode(code, codeVerifier);

    // ── 2) Resolve the Simkl profile (stable id + display name) ──────
    const identity = await fetchSimklSelf(tokens.access_token);
    const expiresAt = simklExpiryDate(tokens);

    // ── 3a) SIGNED OUT → sign-in: provision user + session ───────────
    if (!signedIn) {
      const { sessionToken, userId } = await provisionOAuthSession({
        provider: "simkl",
        providerAccountId: identity.id,
        name: identity.name,
        // Simkl does not expose an email — synthetic, provider-scoped
        // address (never collides with a real mailbox or a Google user).
        email: `simkl-${identity.id}@users.otaku-sync.local`,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        ...(expiresAt
          ? { expiresAt: Math.floor(expiresAt.getTime() / 1000) }
          : {}),
      });

      // Auto-connect: the sign-up account owns this Simkl token.
      await upsertTrackerCredential({
        userId,
        platform: "simkl",
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        username: identity.name,
        expiresAt,
      });

      const redirect = NextResponse.redirect(
        new URL("/dashboard?connected=simkl", request.url),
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
      platform: "simkl",
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      username: identity.name,
      expiresAt,
    });

    // Back to the central hub; the query param triggers the banner.
    return NextResponse.redirect(
      new URL("/dashboard?connected=simkl", request.url),
    );
  } catch (error) {
    // Real cause server-side; generic message to the client (error rule).
    // Simkl burns the code on any failed exchange — the user simply
    // starts over from the Connect button if they retry.
    console.error("[connect/simkl] connection error:", error);
    return NextResponse.json(
      { error: "Could not complete Simkl connection" },
      { status: 500 },
    );
  }
}
