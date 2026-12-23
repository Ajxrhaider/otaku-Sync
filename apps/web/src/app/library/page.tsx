// apps/web/src/app/library/page.tsx
//
// The record: what you're watching and reading, synced across every
// connected service. Server component — entries, hierarchies and the
// connected-tracker list are fetched per request and serialized to the
// interactive LibraryView (filters, grouping, sorting, the ask-user
// conflict prompt and the hierarchy editor all live client-side).
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getConnectedTrackers } from "@/lib/trackers";
import {
  LibraryStoreError,
  getLibrary,
  loadHierarchyPrefs,
} from "@/lib/library/store";
import { resolveHierarchy } from "@otaku-sync/sync-core";
import { LibraryView, type LibraryEntryJson } from "./library-view";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Library",
  description:
    "Your watch/read record — synced across every connected anime and manga service.",
};

export default async function LibraryPage() {
  const session = await auth();
  if (!session) {
    redirect("/?from=library");
  }
  const userId = session.user?.id;
  if (!userId) {
    // Same recovery-card posture as the dashboard: never redirect-loop.
    return (
      <div className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8">
        <div className="max-w-md mx-auto mt-16 bg-gray-900 border border-amber-900/60 rounded-xl p-6 text-center">
          <h1 className="text-xl font-semibold mb-2">
            Session needs a refresh
          </h1>
          <p className="text-sm text-gray-400 mb-6">
            Sign out and sign back in to load your library.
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

  // Three independent reads — run them together (sequential awaits
  // stacked three pooler round-trips on every library render).
  const [entriesResult, prefs, connected] = await Promise.all([
    getLibrary(userId)
      .then((rows) => ({ ok: true as const, rows }))
      .catch((err: unknown) => {
        if (err instanceof LibraryStoreError) {
          return { ok: false as const, rows: [] as unknown[] };
        }
        throw err;
      }),
    loadHierarchyPrefs(userId),
    getConnectedTrackers(userId),
  ]);
  const degraded = !entriesResult.ok; // pre-migration — view explains it
  const entries = entriesResult.rows;

  // Dates → ISO strings for the client boundary.
  const serialized = JSON.parse(JSON.stringify(entries)) as LibraryEntryJson[];

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100">
      <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Library</h1>
            <p className="text-sm text-gray-400 mt-1">
              One record of everything you&apos;re watching and reading — kept
              in sync across your connected services.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/discover"
              className="text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg transition-colors"
            >
              Discover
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

        <LibraryView
          entries={serialized}
          hierarchies={{
            anime: resolveHierarchy("anime", prefs.anime),
            manga: resolveHierarchy("manga", prefs.manga),
          }}
          preferences={prefs}
          connected={connected.map((t) => t.platform)}
          degraded={degraded}
        />
      </div>
    </div>
  );
}
