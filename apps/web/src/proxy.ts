// apps/web/src/proxy.ts
//
// Next 16 request pipeline (the `proxy` convention replaces the deprecated
// `middleware` convention — the dev server logs a migration warning for
// middleware.ts). Runs BEFORE rendering for every matched route:
//
//   1. Auth short-circuit for protected PAGES — /dashboard and /settings
//      redirect to / (307) when no session cookie is present. Doing this
//      here (instead of only inside the page) guarantees the redirect is a
//      real 307 status: with a route-level `loading.tsx`, the page stream
//      starts before `auth()` resolves and the in-page redirect would only
//      fire after a 200 skeleton was already sent (bad for crawlers and
//      for the smoke suite). The page-level `auth()` guard remains as
//      defense-in-depth — the cookie here is presence-checked only, not
//      cryptographically validated.
//   2. X-Request-ID — generated per request (or preserved from a trusted
//      caller) so server logs and client errors are correlatable
//      (voix-erp methodology). Applied to /api/* only.
//   3. Security headers (nosniff, XFO, CSP, Referrer-Policy,
//      Permissions-Policy, COOP, production HSTS) are defined in ONE
//      place — next.config.ts `headers()` — so they cover every response
//      including static assets, and this proxy does not fight them with
//      per-request overrides (an earlier duplicate here silently won the
//      Permissions-Policy key with an older, shorter value).
import { NextResponse, type NextRequest } from "next/server";

// Pages that require a signed-in session (presence-checked here).
// /library joins dashboard/settings because the proxy redirect is a real
// 307 before any HTML streams — the page-level auth() stays as
// defense-in-depth but must not be the first line (a route-level
// loading.tsx would start the stream first and turn the guard into a
// 200-then-redirect, which breaks crawlers and the smoke suite).
const PROTECTED_PAGES = ["/dashboard", "/settings", "/library"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith("/api");

  // ── 1. Auth short-circuit for protected pages ─────────────────────
  // Build the response first (redirect OR pass-through) so security
  // headers below land on BOTH — redirect responses included.
  let response: NextResponse;
  const needsAuth = PROTECTED_PAGES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  if (needsAuth) {
    // Presence check ONLY (auth() still validates cryptographically in the
    // page). Matched loosely on "session" so every NextAuth cookie variant
    // counts — authjs.session-token, __Secure-authjs.session-token, the
    // legacy next-auth.session-token, or a custom cookie name. A false
    // negative here would bounce signed-in users to / while the landing
    // page bounces them back — the production redirect loop.
    const hasSession = request.cookies
      .getAll()
      .some((cookie) => cookie.name.toLowerCase().includes("session"));
    if (!hasSession) {
      response = NextResponse.redirect(new URL("/", request.url), 307);
    } else {
      response = NextResponse.next();
    }
  } else {
    response = NextResponse.next();
  }

  // ── 2. Correlation id + no-store for API responses ────────────────
  if (isApi) {
    response.headers.set(
      "x-request-id",
      request.headers.get("x-request-id") ?? crypto.randomUUID(),
    );
    // Authenticated JSON must never be cached by shared proxies/CDNs —
    // one user's credentials list must not be served to another.
    response.headers.set("Cache-Control", "no-store");
  }

  // Security headers deliberately live in next.config.ts (see the
  // SECURITY_HEADERS block) — static, one definition, every response.

  return response;
}

// Everything except build assets (which carry their own caching headers).
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
