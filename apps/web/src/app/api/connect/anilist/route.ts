// apps/web/src/app/api/connect/anilist/route.ts
//
// Starts the AniList OAuth 2.0 authorization-code flow: redirects the
// browser to AniList's consent screen with our client id and callback URL.
// Plain <a> links on the dashboard point here (never next/link — the route
// leaves the origin, so the RSC payload fetch would fail and warn).
import { NextResponse } from "next/server";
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

  // AniList uses standard OAuth2 authorization-code flow (no PKCE support;
  // state is optional for AniList but the callback validates the session).
  const anilistAuthUrl =
    `https://anilist.co/api/v2/oauth/authorize` +
    `?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code`;

  return NextResponse.redirect(anilistAuthUrl);
}
