// apps/web/src/app/api/connect/kitsu/route.ts
//
// Kitsu connect/sign-in — the POST-based counterpart of the AniList/MAL
// GET→consent→callback flows. Kitsu offers no browser authorization at all
// (official docs: Authorization Code "not yet implemented"; the maintained
// Go client: "Kitsu only has the password grant … no browser authorization"),
// so this route accepts the user's Kitsu email/username + password ONCE,
// exchanges it server-side for tokens (lib/kitsu.ts), and discards the
// password immediately — only tokens are stored, through the same
// upsertTrackerCredential the OAuth callbacks use.
//
// Dual purpose (identical contract to api/connect/*/callback):
//   • SIGNED IN  → link flow: store the Kitsu token as this user's
//     tracker credential, return to the dashboard (?connected=kitsu).
//   • SIGNED OUT → sign-in flow: provision the local user/session via
//     lib/oauth-signin.ts AND auto-link the Kitsu credential, so a fresh
//     sign-up lands on the dashboard with Kitsu already connected.
//
// Transport: accepts EITHER a form POST (the plain <form> in
// components/kitsu-connect-form.tsx — works without JS) or JSON (fetch
// clients). Answers with 303 redirects in both success and failure so the
// browser always ends on a normal page; failures flash
// ?connectError=kitsu (generic copy — provider payloads never reach the
// client, and the password is never logged).
//
// Rate limit: 5 credential exchanges/minute/IP — tighter than the OAuth
// starts (15/min) because this endpoint is a direct password oracle.
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { upsertTrackerCredential } from "@/lib/trackers";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  exchangeKitsuPassword,
  fetchKitsuSelf,
  kitsuExpiryDate,
} from "@/lib/kitsu";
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
    `connect-kitsu:${clientIp(request.headers)}`,
    5,
    60_000,
  );
  if (!limit.allowed) {
    return NextResponse.redirect(backTo(request, "/?connectError=kitsu"), 303);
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
    ? "/dashboard?connectError=kitsu"
    : "/?connectError=kitsu";

  if (!username || !password) {
    return NextResponse.redirect(backTo(request, failure), 303);
  }

  try {
    // ── 1) Password grant → tokens (password discarded after this) ──
    const tokens = await exchangeKitsuPassword(username, password);

    // ── 2) Resolve the Kitsu profile (stable id + display name) ──────
    const identity = await fetchKitsuSelf(tokens.accessToken);
    const expiresAt = kitsuExpiryDate(tokens);

    // ── 3a) SIGNED OUT → provision user + session ────────────────────
    if (!signedIn) {
      const { sessionToken, userId } = await provisionOAuthSession({
        provider: "kitsu",
        providerAccountId: identity.id,
        name: identity.name,
        // Kitsu may not expose an email — synthetic, provider-scoped
        // address (never collides with a real mailbox or other provider).
        email: `kitsu-${identity.id}@users.otaku-sync.local`,
        accessToken: tokens.accessToken,
        // Kitsu may return no refresh token — null must become undefined
        // for the session helper's optional field.
        refreshToken: tokens.refreshToken ?? undefined,
        ...(expiresAt
          ? { expiresAt: Math.floor(expiresAt.getTime() / 1000) }
          : {}),
      });

      // Auto-connect: the sign-up account owns this Kitsu token.
      await upsertTrackerCredential({
        userId,
        platform: "kitsu",
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        username: identity.name,
        expiresAt,
      });

      const redirect = NextResponse.redirect(
        backTo(request, "/dashboard?connected=kitsu"),
        303,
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
      platform: "kitsu",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      username: identity.name,
      expiresAt,
    });

    return NextResponse.redirect(
      backTo(request, "/dashboard?connected=kitsu"),
      303,
    );
  } catch (error) {
    // Real cause server-side; the browser only ever sees the flash param
    // (never credentials, never provider payloads).
    console.error("[connect/kitsu] connection error:", error);
    return NextResponse.redirect(backTo(request, failure), 303);
  }
}
