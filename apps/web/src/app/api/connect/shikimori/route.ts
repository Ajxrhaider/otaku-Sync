// apps/web/src/app/api/connect/shikimori/route.ts
//
// Shikimori OAuth initiation: rate-limits starts per IP, validates the
// SHIKIMORI_* config, mints the state (CSRF) + PKCE verifier, computes
// the S256 code_challenge (sent even though Shikimori only REQUIRES
// PKCE for public clients — a confidential client may also send it, and
// matching the official guide's authorize URL byte-for-byte removes a
// whole class of "works in docs, 400s in prod" surprises), stores both
// as cookies, and redirects to the consent page on shikimori.io.
//
// Scope: `user_rates` — the library read/write permission sync needs.
// A token minted without it silently cannot touch rates (Shikimori
// treats unknown/omitted scope as a weaker grant, not an error).
//
// User-Agent: the exchange and every later API call send
// "otaku-sync/1.0" — Shikimori bans IPs with default UAs (see
// lib/shikimori.ts).
import { NextResponse } from "next/server";
import crypto from "crypto";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  SHIKIMORI_AUTHORIZE_URL,
  SHIKIMORI_SCOPE,
  shikimoriConfig,
} from "@/lib/shikimori";

export async function GET(request: Request) {
  // Bounded starts per client IP (mirrors AniList/MAL/Simkl): 15 OAuth
  // initiations/minute — slows credential-stuffing against the consent
  // hop without inconveniencing a real user.
  const limit = rateLimit(
    `connect-shikimori:${clientIp(request.headers)}`,
    15,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many connection attempts — try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const config = shikimoriConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Configuration block missing core Shikimori system variables." },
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

  const authorizationUrl = new URL(SHIKIMORI_AUTHORIZE_URL);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizationUrl.searchParams.set("scope", SHIKIMORI_SCOPE);
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");

  const response = NextResponse.redirect(authorizationUrl.toString());
  const isProd = process.env.NODE_ENV === "production";

  response.cookies.set("shikimori_oauth_state", state, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10, // 10 minutes
    sameSite: "lax",
  });

  response.cookies.set("shikimori_oauth_verifier", codeVerifier, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10,
    sameSite: "lax",
  });

  return response;
}
