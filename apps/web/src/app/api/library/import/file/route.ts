// POST /api/library/import/file — ingest a user-supplied CSV/JSON file
// (export/import, PR #42). The client sends the file's text; the server
// parses, validates, and merges each row through ingestItem under the
// "anime-planet" platform, reporting the usual per-platform outcome
// plus row-level warnings (skips, bad altIds).
//
//   200  { outcomes: [ImportOutcome], warnings: string[] }
//   400  empty text / malformed file / no importable rows
//   401  no session
//   403  cross-origin
//   429  rate limited
//   503  library storage unavailable
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { isTrustedOrigin, syncCorsHeaders } from "@/lib/origin-guard";
import { runFileImport, FileImportError } from "@/lib/library/import";
import { LibraryStoreError } from "@/lib/library/store";

/** Same order of magnitude as a platform import; files are one-shot. */
const MAX_TEXT_CHARS = 10_000_000; // ~10 MB of text

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: syncCorsHeaders });
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: syncCorsHeaders },
      );
    }

    const limit = rateLimit(
      `library-import-file:${session.user.id}`,
      5,
      60_000,
    );
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error:
            "File imports are limited to 5 per minute — try again shortly.",
        },
        {
          status: 429,
          headers: {
            ...syncCorsHeaders,
            "Retry-After": String(limit.retryAfterSec),
          },
        },
      );
    }

    if (!isTrustedOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin request rejected" },
        { status: 403, headers: syncCorsHeaders },
      );
    }

    let payload: unknown = null;
    try {
      payload = await request.json();
    } catch {
      payload = null;
    }
    const text =
      payload && typeof payload === "object"
        ? (payload as { text?: unknown }).text
        : undefined;
    if (typeof text !== "string" || !text.trim()) {
      return NextResponse.json(
        { error: "Attach the file's text content (text)." },
        { status: 400, headers: syncCorsHeaders },
      );
    }
    if (text.length > MAX_TEXT_CHARS) {
      return NextResponse.json(
        { error: "File too large — 10 MB max." },
        { status: 400, headers: syncCorsHeaders },
      );
    }

    const { outcome, warnings } = await runFileImport(session.user.id, text);
    return NextResponse.json(
      { outcomes: [outcome], warnings },
      { headers: syncCorsHeaders },
    );
  } catch (err) {
    if (err instanceof FileImportError) {
      return NextResponse.json(
        { error: err.message },
        { status: 400, headers: syncCorsHeaders },
      );
    }
    if (err instanceof LibraryStoreError) {
      return NextResponse.json(
        { error: err.message, degraded: true },
        { status: 503, headers: syncCorsHeaders },
      );
    }
    console.error("[library/import/file] unexpected failure:", err);
    return NextResponse.json(
      { error: "File import failed" },
      { status: 500, headers: syncCorsHeaders },
    );
  }
}
