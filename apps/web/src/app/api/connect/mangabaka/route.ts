// apps/web/src/app/api/connect/mangabaka/route.ts
//
// MangaBaka OAuth initiation: rate-limits starts per IP, validates the
// MANGABAKA_* config, mints the state (CSRF) + PKCE verifier,
// computes the S256 code_challenge (S256 is the ONLY method MangaBaka
// supports), stores both as cookies, and redirects to the consent page
// on mangabaka.org.
//
// Scope: `openid profile library.read offline_access` — openid is
// mandatory (the API validates tokens through userinfo), offline_access
// is required for a refresh token to be issued at all, library.read is
// the library permission the dashboard/sync reads use. library.write
// waits until sync push ships (guide: ask for the fewest scopes).
import { NextResponse } from "next/server";
import crypto from "crypto";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  MANGABAKA_AUTHORIZE_URL,
  MANGABAKA_SCOPE,
  mangabakaConfig,
} from "@/lib/mangabaka";

export async function GET(request: Request) {
  // Bounded starts per client IP (mirrors AniList/MAL/Simkl/Shikimori):
  // 15 OAuth initiations/minute — slows credential-stuffing against
  // the consent hop without inconveniencing a real user.
  const limit = rateLimit(
    `connect-mangabaka:${clientIp(request.headers)}`,
    15,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many connection attempts — try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const config = mangabakaConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Configuration block missing core MangaBaka system variables." },
      { status: 500 },
    );
  }

  // High-entropy CSRF state + PKCE verifier (100 hex chars — well inside
  // the 43–128 char PKCE window).
  const state = crypto.randomBytes(32).toString("hex");
  const codeVerifier = crypto.randomBytes(50).toString("hex");

  // S256 challenge = BASE64URL(SHA256(verifier)).
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  const authorizationUrl = new URL(MANGABAKA_AUTHORIZE_URL);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("redirect_uri", config.redirectUri);
  // URLSearchParams encodes the spaces in the scope list itself.
  authorizationUrl.searchParams.set("scope", MANGABAKA_SCOPE);
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");

  const response = NextResponse.redirect(authorizationUrl.toString());
  const isProd = process.env.NODE_ENV === "production";

  response.cookies.set("mangabaka_oauth_state", state, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10, // 10 minutes
    sameSite: "lax",
  });

  response.cookies.set("mangabaka_oauth_verifier", codeVerifier, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10,
    sameSite: "lax",
  });

  return response;
}
