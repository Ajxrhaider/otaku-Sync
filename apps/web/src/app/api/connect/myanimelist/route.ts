// apps/web/src/app/api/connect/myanimelist/route.ts
//
// MyAnimeList OAuth initiation: rate-limits starts per IP, validates the
// MAL_* config, then mints the state (CSRF) + PKCE verifier/challenge
// pair, stores both as cookies, and redirects to MAL's consent screen.
// The callback route verifies state + verifier before exchanging the
// code — see api/connect/myanimelist/callback/route.ts.
import { NextResponse } from "next/server";
import crypto from "crypto";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export async function GET(request: Request) {
  const clientId = process.env.MAL_CLIENT_ID;
  const redirectUri = process.env.MAL_REDIRECT_URI;

  // Bounded starts per client IP (voix-style login limits): 15 OAuth
  // initiations/minute — slows credential-stuffing against the consent hop.
  const limit = rateLimit(
    `connect-mal:${clientIp(request.headers)}`,
    15,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many connection attempts — try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  if (!clientId || !redirectUri) {
    return NextResponse.json(
      { error: "Configuration block missing core MAL system variables." },
      { status: 500 },
    );
  }

  // Generate unique high-entropy strings for OAuth cross-verification
  const state = crypto.randomBytes(32).toString("hex");
  const codeVerifier = crypto.randomBytes(50).toString("hex"); // Safely generates 100 characters

  // Construct target gateway URL
  const authorizationUrl = new URL(
    "https://myanimelist.net/v1/oauth2/authorize",
  );
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", clientId);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("redirect_uri", redirectUri);
  authorizationUrl.searchParams.set("code_challenge", codeVerifier);
  authorizationUrl.searchParams.set("code_challenge_method", "plain");

  // CRITICAL FIX: Create the redirect response object FIRST
  const response = NextResponse.redirect(authorizationUrl.toString());

  const isProd = process.env.NODE_ENV === "production";

  // Attach cookies directly to the outgoing response headers
  response.cookies.set("mal_oauth_state", state, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10, // 10 minutes
    sameSite: "lax",
  });

  response.cookies.set("mal_oauth_verifier", codeVerifier, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10,
    sameSite: "lax",
  });

  return response;
}
