// apps/web/src/app/api/connect/anilist/route.ts
//
// Starts the AniList OAuth 2.0 authorization-code flow: redirects the
// browser to AniList's consent screen with our client id and callback URL.
// Plain <a> links on the dashboard point here (never next/link — the route
// leaves the origin, so the RSC payload fetch would fail and warn).
//
// The SAME entry point doubles as "Continue with AniList" sign-in on the
// landing page: the callback branches on whether a session cookie exists
// (signed in → link tracker, signed out → provision user + session).
//
// CSRF protection: a random `state` is minted here, kept in an httpOnly
// cookie, and must echo back on the callback. Without it, an attacker
// could feed a victim's browser a consent URL carrying the ATTACKER's
// code and have the victim's account store the attacker's token.
import { NextResponse } from "next/server";
import crypto from "crypto";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export async function GET(request: Request) {
  const clientId = process.env.ANILIST_CLIENT_ID;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;

  // Bounded starts per client IP (voix-style login limits): 15 OAuth
  // initiations/minute — slows credential-stuffing against the consent hop.
  const limit = rateLimit(
    `connect-anilist:${clientIp(request.headers)}`,
    15,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many connection attempts — try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  // Fail loudly but safely when the deployment is missing OAuth config —
  // a redirect to AniList with an empty client id would 400 there instead.
  if (!clientId || !appUrl) {
    console.error(
      "[connect/anilist] missing ANILIST_CLIENT_ID or NEXT_PUBLIC_APP_URL",
    );
    return NextResponse.json(
      { error: "AniList sign-in is not configured on this deployment." },
      { status: 503 },
    );
  }

  const redirectUri = `${appUrl}/api/connect/anilist/callback`;

  // One-time state: random, stored in an httpOnly cookie, echoed by
  // AniList untouched. The callback compares and clears it BEFORE using
  // the code (values are never logged — booleans only).
  const state = crypto.randomBytes(32).toString("hex");

  // AniList uses standard OAuth2 authorization-code flow (no PKCE support;
  // state is optional for AniList but our callback enforces it).
  const anilistAuthUrl =
    `https://anilist.co/api/v2/oauth/authorize` +
    `?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&state=${state}`;

  const response = NextResponse.redirect(anilistAuthUrl);
  response.cookies.set("anilist_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 10, // 10 minutes — matches the MAL flow
    sameSite: "lax",
  });
  return response;
}
