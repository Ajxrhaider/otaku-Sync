// apps/web/src/app/api/connect/mangaupdates/route.ts
//
// MangaUpdates connect/sign-in — the POST-based counterpart of the
// AniList/MAL GET→consent→callback flows, same shape as
// api/connect/kitsu/route.ts. MangaUpdates has NO OAuth client
// registration and NO consent screen: its API authenticates with a
// session JWT minted from username + password (PUT /v1/account/login —
// see lib/mangaupdates.ts), so this route accepts the member's
// credentials ONCE, exchanges them server-side, and discards the
// password immediately — only the session token is stored, through the
// same upsertTrackerCredential the OAuth callbacks use.
//
// Dual purpose (identical contract to api/connect/*/callback):
//   • SIGNED IN  → link flow: store the MU token as this user's
//     tracker credential, return to the dashboard (?connected=mangaupdates).
//   • SIGNED OUT → sign-in flow: provision the local user/session via
//     lib/oauth-signin.ts AND auto-link the MangaUpdates credential, so
//     a fresh sign-up lands on the dashboard with MangaUpdates connected.
//
// Transport: accepts EITHER a form POST (the plain <form> in
// components/mangaupdates-connect-form.tsx — works without JS) or JSON
// (fetch clients). Answers with 303 redirects in both success and
// failure so the browser always ends on a normal page; failures flash
// ?connectError=mangaupdates (generic copy — provider payloads never
// reach the client, and the password is never logged).
//
// Single-session caveat (copied into the form's disclosure): MU's
// session JWT is shared with the member's browser cookie — we NEVER
// call POST /account/logout (it would kick them out of the website),
// and a website-side logout invalidates our token (reconnect fixes it).
//
// Rate limit: 5 credential exchanges/minute/IP — tighter than the
// OAuth starts (15/min) because this endpoint is a direct password
// oracle (the official API also 429s; its Retry-After is honored by
// simply failing fast into the flash).
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { upsertTrackerCredential } from "@/lib/trackers";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { fetchMangaupdatesSelf, loginMangaupdates } from "@/lib/mangaupdates";
import {
  provisionOAuthSession,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/oauth-signin";

/** Where each outcome lands; the page renders the matching banner. */
function backTo(request: NextRequest, path: string): URL {
  return new URL(path, request.url);
}

export async function POST(request: NextRequest) {
  // Bounded credential exchanges per IP (see header comment).
  const limit = rateLimit(
    `connect-mangaupdates:${clientIp(request.headers)}`,
    5,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.redirect(
      backTo(request, "/?connectError=mangaupdates"),
      303,
    );
  }

  // ── Read credentials (form or JSON) ─────────────────────────────────
  let username = "";
  let password = "";
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await request.json()) as {
        username?: unknown;
        password?: unknown;
      };
      username = typeof body.username === "string" ? body.username : "";
      password = typeof body.password === "string" ? body.password : "";
    } else {
      const form = await request.formData();
      username = String(form.get("username") ?? "");
      password = String(form.get("password") ?? "");
    }
  } catch {
    // Malformed body — same generic failure as bad credentials.
  }

  username = username.trim();

  const session = await auth();
  const signedIn = Boolean(session?.user?.id);
  // Failures land where the user started: dashboard for linked users,
  // the landing page for visitors (which renders the flash banner).
  const failure = signedIn
    ? "/dashboard?connectError=mangaupdates"
    : "/?connectError=mangaupdates";

  if (!username || !password) {
    return NextResponse.redirect(backTo(request, failure), 303);
  }

  try {
    // ── 1) Login → session JWT (password discarded after this) ───────
    const sessionToken = await loginMangaupdates(username, password);

    // ── 2) Resolve the MU profile (stable id + display name) ─────────
    const identity = await fetchMangaupdatesSelf(sessionToken.token);

    // ── 3a) SIGNED OUT → provision user + session ────────────────────
    if (!signedIn) {
      const { sessionToken: authSession, userId } = await provisionOAuthSession(
        {
          provider: "mangaupdates",
          providerAccountId: identity.id,
          name: identity.name,
          // MU exposes no email on profile — synthetic, provider-scoped
          // address (never collides with a real mailbox or other provider).
          email: `mangaupdates-${identity.id}@users.otaku-sync.local`,
          accessToken: sessionToken.token,
          // No refresh token exists for MU — omit rather than send null.
          ...(sessionToken.expiresAt
            ? {
                expiresAt: Math.floor(sessionToken.expiresAt.getTime() / 1000),
              }
            : {}),
        },
      );

      // Auto-connect: the sign-up account owns this MU session token.
      await upsertTrackerCredential({
        userId,
        platform: "mangaupdates",
        accessToken: sessionToken.token,
        refreshToken: null,
        username: identity.name,
        expiresAt: sessionToken.expiresAt,
      });

      const redirect = NextResponse.redirect(
        backTo(request, "/dashboard?connected=mangaupdates"),
        303,
      );
      redirect.cookies.set(
        sessionCookieName(request.url),
        authSession,
        sessionCookieOptions(request.url),
      );
      return redirect;
    }

    // ── 3b) SIGNED IN → link flow ────────────────────────────────────
    await upsertTrackerCredential({
      userId: session!.user!.id,
      platform: "mangaupdates",
      accessToken: sessionToken.token,
      refreshToken: null,
      username: identity.name,
      expiresAt: sessionToken.expiresAt,
    });

    return NextResponse.redirect(
      backTo(request, "/dashboard?connected=mangaupdates"),
      303,
    );
  } catch (error) {
    // Real cause server-side; the browser only ever sees the flash param
    // (never credentials, never provider payloads).
    console.error("[connect/mangaupdates] connection error:", error);
    return NextResponse.redirect(backTo(request, failure), 303);
  }
}
