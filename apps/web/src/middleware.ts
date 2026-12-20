// apps/web/src/middleware.ts
//
// Adds an X-Request-ID to every API response (methodology adopted from
// voix-erp's structured request logs): clients and uptime probes can quote
// the id, and server logs that echo it become correlatable. The id is
// generated per request; an incoming x-request-id from a trusted caller is
// preserved so end-to-end traces line up.
import { NextResponse, type NextRequest } from "next/server";

export function middleware(request: NextRequest) {
  const requestId =
    request.headers.get("x-request-id") ?? crypto.randomUUID();

  const response = NextResponse.next();
  response.headers.set("x-request-id", requestId);
  return response;
}

// Only API routes need correlation ids — pages skip the overhead.
export const config = {
  matcher: "/api/:path*",
};
