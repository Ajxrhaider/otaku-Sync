// apps/web/src/lib/origin-guard.ts
//
// Origin guard + CORS headers for the state-changing sync routes (shared
// by POST /api/sync and POST /api/sync/push — one definition, no drift).
import type { NextRequest } from "next/server";

// Helper for CORS headers. `*` is acceptable here because the routes
// require a session cookie (SameSite=Lax → never sent cross-site) and we
// never set Access-Control-Allow-Credentials.
export const syncCorsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

/**
 * Origin guard for state-changing requests. Browsers always send Origin on
 * cross-origin POSTs; we accept: same-origin, extension origins, and
 * non-browser clients (no Origin header at all).
 */
export function isTrustedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // curl / server-to-server

  // 1) Same-origin: compare against the URL the request actually arrived
  //    on. Works even when NEXT_PUBLIC_APP_URL is unset or the app sits
  //    behind a reverse proxy that rewrites the public origin — without
  //    this fallback every browser POST 403'd in those setups.
  try {
    if (new URL(origin).origin === new URL(request.url).origin) return true;
  } catch {
    // fall through
  }

  // 2) Configured public origin (NEXT_PUBLIC_APP_URL), when present.
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      if (new URL(origin).origin === new URL(appUrl).origin) return true;
    } catch {
      // fall through
    }
  }

  // Browser extensions run under chrome-extension:// / moz-extension://.
  return /^(chrome|moz|ms)-extension:\/\//.test(origin);
}
