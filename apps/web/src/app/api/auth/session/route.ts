// apps/web/src/app/api/auth/session/route.ts
//
// Minimal session probe: returns the current session's user object (or
// null when signed out) as plain JSON. Used by the browser extension and
// quick client-side "am I signed in?" checks; Auth.js's own
// /api/auth/session (the catch-all handlers) remains the canonical full
// session read. The proxy already stamps /api responses with
// Cache-Control: no-store, so this can never be cached cross-user.
import { NextResponse } from "next/server";
import { auth } from "@/auth";

export async function GET() {
  const session = await auth();
  return NextResponse.json(session?.user || null);
}
