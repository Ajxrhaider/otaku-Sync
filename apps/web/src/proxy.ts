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
//   3. Security headers — applied to ALL matched responses:
//        X-Content-Type-Options: nosniff        (no MIME sniffing)
//        X-Frame-Options: DENY                  (no clickjacking frames)
//        Referrer-Policy: strict-origin-when-cross-origin
//        Permissions-Policy: camera/mic/geo off
//        Strict-Transport-Security              (https-only, 1 year)
//      CSP is deliberately omitted: Next.js inline bootstrap scripts make
//      a strict policy break hydration without 'unsafe-inline' — revisit
//      if self-hosting with nonces.
import { NextResponse, type NextRequest } from "next/server";

// Pages that require a signed-in session (presence-checked here).
const PROTECTED_PAGES = ["/dashboard", "/settings"];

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

  // ── 3. Baseline security headers on every response ────────────────
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  response.headers.set(
    "Strict-Transport-Security",
    "max-age=63072000; includeSubDomains",
  );

  return response;
}

// Everything except build assets (which carry their own caching headers).
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
