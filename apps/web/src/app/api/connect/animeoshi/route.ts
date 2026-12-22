// apps/web/src/app/api/connect/animeoshi/route.ts
//
// AnimeOshi OAuth initiation: rate-limits starts per IP, validates the
// ANIMEOSHI_* config, mints the state (CSRF) + PKCE verifier,
// computes the S256 code_challenge, stores both as cookies, and
// redirects to the consent page on www.animeoshi.com.
//
// NO scope parameter — the reference integration (MALSync PR #4224)
// sends none and AnimeOshi's consent page documents none; inventing a
// scope list risks a rejection the provider gives no error page for.
// Public client: client_id only (there is no client secret).
import { NextResponse } from "next/server";
import crypto from "crypto";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { ANIMEOSHI_AUTHORIZE_URL, animeoshiConfig } from "@/lib/animeoshi";

export async function GET(request: Request) {
  // Bounded starts per client IP (mirrors the other OAuth flows):
  // 15 OAuth initiations/minute.
  const limit = rateLimit(
    `connect-animeoshi:${clientIp(request.headers)}`,
    15,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many connection attempts — try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const config = animeoshiConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Configuration block missing core AnimeOshi system variables." },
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

  const authorizationUrl = new URL(ANIMEOSHI_AUTHORIZE_URL);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");
  // No `scope` — see header comment.

  const response = NextResponse.redirect(authorizationUrl.toString());
  const isProd = process.env.NODE_ENV === "production";

  response.cookies.set("animeoshi_oauth_state", state, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10, // 10 minutes
    sameSite: "lax",
  });

  response.cookies.set("animeoshi_oauth_verifier", codeVerifier, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10,
    sameSite: "lax",
  });

  return response;
}
