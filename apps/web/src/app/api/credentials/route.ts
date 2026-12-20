// apps/web/src/app/api/credentials/route.ts
//
// GET /api/credentials — returns the signed-in user's linked trackers as
// [{ platform, username }]. Reads through the unified store (lib/trackers)
// so connections written by either backend (raw or Prisma) appear here —
// previously this route only saw Prisma-written rows while the dashboard
// only saw raw-written rows.
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getConnectedTrackers } from "@/lib/trackers";

export async function GET() {
  try {
    const session = await auth();

    // STRICT GUARD: Stop execution if user is completely logged out.
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Logged out. Please sign in to your account first." },
        { status: 401 },
      );
    }

    const credentials = await getConnectedTrackers(session.user.id);

    return NextResponse.json(credentials);
  } catch (error) {
    // Log details server-side; return a generic body (no internals leaked).
    console.error("[credentials] failed to aggregate tracker state:", error);
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
