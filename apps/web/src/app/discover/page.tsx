// apps/web/src/app/discover/page.tsx
//
// Discover — search the global anime/manga catalog (AniList, public)
// and add titles straight into your library. This is the "find
// something new" half of a full tracking service: before this page,
// the only way a title entered the record was by importing it from a
// tracker you already used. Server component: session + header, the
// search itself is client-side (it needs keystrokes).
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { DiscoverView } from "./discover-view";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Discover",
  description:
    "Search the global anime and manga catalog and add titles to your library.",
};

export default async function DiscoverPage() {
  const session = await auth();
  if (!session) {
    redirect("/?from=discover");
  }
  const userId = session.user?.id;
  if (!userId) {
    // Same recovery-card posture as /library: never redirect-loop.
    return (
      <div className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8">
        <div className="max-w-md mx-auto mt-16 bg-gray-900 border border-amber-900/60 rounded-xl p-6 text-center">
          <h1 className="text-xl font-semibold mb-2">
            Session needs a refresh
          </h1>
          <p className="text-sm text-gray-400 mb-6">
            Sign out and sign back in to search the catalog.
          </p>
          <Link
            href="/"
            className="text-sm font-semibold bg-gray-800 hover:bg-gray-700 border border-gray-700 px-4 py-2 rounded-lg"
          >
            Back to home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100">
      <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Discover</h1>
            <p className="text-sm text-gray-400 mt-1">
              Search the global catalog — add anything straight to your library
              and start tracking it here.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/library"
              className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
            >
              Library
            </Link>
            <Link
              href="/dashboard"
              className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
            >
              Dashboard
            </Link>
            <Link
              href="/settings"
              className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
            >
              Settings
            </Link>
          </div>
        </header>

        <DiscoverView />
      </div>
    </div>
  );
}
