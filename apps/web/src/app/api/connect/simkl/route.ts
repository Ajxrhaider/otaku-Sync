// apps/web/src/app/api/connect/simkl/route.ts
//
// Simkl OAuth V2 initiation: rate-limits starts per IP, validates the
// SIMKL_* config, mints the state (CSRF) + PKCE verifier, computes the
// S256 code_challenge (Simkl REJECTS plain — S256 is mandatory for
// every V2 client type), stores both as cookies, and redirects to the
// consent page on simkl.com (never api.simkl.com — that host has no
// authorize page and 404s). The callback verifies state + verifier
// before exchanging the code — see api/connect/simkl/callback/route.ts.
//
// Scope: "media:read media:write" — omitting scope silently yields a
// read-only token (an unrecognized scope string is treated as read-only
// too, with no error anywhere), so we always send both explicitly.
import { NextResponse } from "next/server";
import crypto from "crypto";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { SIMKL_AUTHORIZE_URL, simklConfig } from "@/lib/simkl";

export async function GET(request: Request) {
  // Bounded starts per client IP (mirrors MAL/AniList): 15 OAuth
  // initiations/minute — slows credential-stuffing against the consent
  // hop without inconveniencing a real user.
  const limit = rateLimit(
    `connect-simkl:${clientIp(request.headers)}`,
    15,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many connection attempts — try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const config = simklConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Configuration block missing core Simkl system variables." },
      { status: 500 },
    );
  }

  // High-entropy CSRF state + PKCE verifier (100 hex chars ≈ 400 bits —
  // Simkl's spec window is 43–128 chars, and hex is well inside it).
  const state = crypto.randomBytes(32).toString("hex");
  const codeVerifier = crypto.randomBytes(50).toString("hex");

  // S256 challenge = BASE64URL(SHA256(verifier)) — Simkl re-derives it
  // from the verifier sent at exchange time and matches the pair.
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  const authorizationUrl = new URL(SIMKL_AUTHORIZE_URL);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");
  authorizationUrl.searchParams.set("scope", "media:read media:write");

  const response = NextResponse.redirect(authorizationUrl.toString());
  const isProd = process.env.NODE_ENV === "production";

  response.cookies.set("simkl_oauth_state", state, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10, // 10 minutes
    sameSite: "lax",
  });

  response.cookies.set("simkl_oauth_verifier", codeVerifier, {
    httpOnly: true,
    secure: isProd,
    path: "/",
    maxAge: 60 * 10,
    sameSite: "lax",
  });

  return response;
}
