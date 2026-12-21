// apps/web/src/app/api/connect/anilist/callback/route.ts
//
// AniList OAuth callback — dual purpose:
//   • SIGNED IN  → link flow (original behaviour): exchange the `code`
//     for an access token, resolve the viewer's username, persist the
//     credential, return to the dashboard with ?connected=anilist.
//   • SIGNED OUT → sign-in flow: same exchange, then provision the local
//     user/session via lib/oauth-signin.ts AND store the AniList token as
//     that user's tracker credential, so a fresh sign-up lands on the
//     dashboard with AniList already connected.
//
// Credentials go through the unified upsert so they land in whichever
// storage backend the deployment has (raw table, Prisma, or both — see
// lib/trackers.ts). CSRF: the `state` minted by /api/connect/anilist must
// match the anilist_oauth_state cookie; mismatch = 400 before any token
// exchange (state/code values are never logged).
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

// AniList Viewer lookup — id/name/email drive both flows (sign-in needs
// the stable provider account id; email powers account linking).
const VIEWER_QUERY = `
  query {
    Viewer {
      id
      name
      email
    }
  }
`;

export async function GET(request: NextRequest) {
  // Bounded callback hits per IP (30/min): the exchange below talks to a
  // third-party token endpoint, so an unbounded route would let anyone
  // grind code values against AniList from here. Real users produce ONE
  // callback per sign-in/connect — the limit is far above human traffic.
  const limit = rateLimit(
    `oauth-cb-anilist:${clientIp(request.headers)}`,
    30,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts — try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const session = await auth();
  const signedIn = Boolean(session?.user?.id);

  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");

  // ── State (CSRF) validation — required for BOTH flows ────────────────
  const cookieStore = await cookies();
  const savedState = cookieStore.get("anilist_oauth_state")?.value;
  // Booleans only in the log — never state/code values.
  console.info("[connect/anilist] handshake check:", {
    hasCode: Boolean(code),
    hasSession: signedIn,
    stateMatches: Boolean(state && savedState && state === savedState),
  });
  if (code && cookieStore.get("anilist_oauth_state")) {
    cookieStore.delete("anilist_oauth_state");
  }
  if (!code || !state || !savedState || state !== savedState) {
    return NextResponse.json(
      { error: "OAuth flow interrupted: state validation failed." },
      { status: 400 },
    );
  }

  // Signed-out visitors without a session used to get a bare 401 here —
  // that path is now the sign-in flow. The guard only applies when the
  // exchange fails below (no code = nothing to exchange either way).
  if (!signedIn && !code) {
    return NextResponse.json(
      { error: "Unauthorized. Please log in first." },
      { status: 401 },
    );
  }

  try {
    // 1) Exchange the temporary code for a permanent access token.
    const clientId = process.env.ANILIST_CLIENT_ID;
    const clientSecret = process.env.ANILIST_CLIENT_SECRET;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!clientId || !clientSecret || !appUrl) {
      throw new Error("AniList OAuth is not configured");
    }

    const tokenResponse = await fetch("https://anilist.co/api/v2/oauth/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${appUrl}/api/connect/anilist/callback`,
        code,
      }),
    });

    const tokenData = await tokenResponse.json();

    if (!tokenResponse.ok) {
      // AniList's error text is safe to log, not to return to the client.
      console.error("[connect/anilist] token exchange failed:", tokenData);
      throw new Error("token exchange failed");
    }

    const accessToken = tokenData.access_token as string;

    // 2) Resolve who this token belongs to (id + display name + email).
    const userResponse = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query: VIEWER_QUERY }),
    });

    const userData = await userResponse.json();
    const viewer = userData.data?.Viewer;
    const anilistId = viewer?.id != null ? String(viewer.id) : null;
    const anilistUsername: string = viewer?.name || "Unknown User";
    const viewerEmail: string | null =
      typeof viewer?.email === "string" && viewer.email
        ? viewer.email
        : // Synthetic address when AniList withholds the mailbox — scoped
          // to this provider so it can never collide with a real inbox or
          // with a Google-created user's email.
          anilistId
          ? `anilist-${anilistId}@users.otaku-sync.local`
          : null;

    // 3a) SIGNED OUT → sign-in: provision user + session, auto-connect.
    if (!signedIn) {
      if (!anilistId) {
        throw new Error("AniList Viewer id missing from profile response");
      }
      const { sessionToken, userId } = await provisionOAuthSession({
        provider: "anilist",
        providerAccountId: anilistId,
        name: anilistUsername,
        email: viewerEmail,
        accessToken,
        ...(tokenData.expires_in
          ? { expiresAt: Math.floor(Date.now() / 1000) + tokenData.expires_in }
          : {}),
      });

      // The new account gets the AniList token as its tracker credential
      // — dashboard shows "Connected as <name>" immediately after signup.
      await upsertTrackerCredential({
        userId,
        platform: "anilist",
        accessToken,
        username: anilistUsername,
      });

      const redirect = NextResponse.redirect(
        `${appUrl}/dashboard?connected=anilist`,
      );
      redirect.cookies.set(
        sessionCookieName(request.url),
        sessionToken,
        sessionCookieOptions(request.url),
      );
      return redirect;
    }

    // 3b) SIGNED IN → link flow (original behaviour).
    await upsertTrackerCredential({
      userId: session!.user!.id,
      platform: "anilist",
      accessToken,
      username: anilistUsername,
    });

    // 4) Return to the dashboard; the query param triggers the banner.
    return NextResponse.redirect(`${appUrl}/dashboard?connected=anilist`);
  } catch (error) {
    // Log the real cause server-side; the client gets a generic message
    // (no stack traces, no provider payloads — see the error-handling rule).
    console.error("[connect/anilist] connection error:", error);
    return NextResponse.json(
      { error: "Could not complete AniList connection" },
      { status: 500 },
    );
  }
}
