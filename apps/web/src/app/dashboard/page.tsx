// apps/web/src/app/dashboard/page.tsx
//
// Main authenticated dashboard: session header, linked-tracker cards,
// developer tools (test sync + offline queue playground), and the sync
// activity feed. Server component — data is fetched at request time.
import { auth, signOut } from "@/auth";
import { redirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { getConnectedTrackers } from "@/lib/trackers";
import {
  getSyncActivityCountSafe,
  getSyncHistorySafe,
} from "@/lib/sync-history";
import { listResolved } from "@/lib/sync-queue";
import { getLibrary, LibraryStoreError } from "@/lib/library/store";
import { TestSyncButton } from "./test-button";
import { QueuePlayground } from "./components/QueuePlayground";
import SyncActivityFeed from "@/components/SyncActivityFeed";
import { KitsuConnectForm } from "@/components/kitsu-connect-form";
import { MangaupdatesConnectForm } from "@/components/mangaupdates-connect-form";

// The trackers whose connect flows are fully wired in this repo.
// Kitsu and MangaUpdates post credentials (no browser authorization
// exists for either — see lib/kitsu.ts / lib/mangaupdates.ts), so their
// cards render the form instead of an <a>. Every OAuth platform
// (AniList, MAL, Simkl, Shikimori) renders an <a>.
const TRACKERS = [
  {
    platform: "anilist",
    name: "AniList",
    initials: "AL",
    accent: "bg-indigo-600",
    connectHref: "/api/connect/anilist",
  },
  {
    platform: "myanimelist",
    name: "MyAnimeList",
    initials: "MAL",
    accent: "bg-blue-700",
    connectHref: "/api/connect/myanimelist",
  },
  {
    platform: "kitsu",
    name: "Kitsu",
    initials: "KS",
    accent: "bg-rose-600",
    // Posted to by the inline credential form (no redirect flow exists).
    connectHref: "/api/connect/kitsu",
  },
  {
    platform: "simkl",
    name: "Simkl",
    initials: "SK",
    accent: "bg-emerald-600",
    connectHref: "/api/connect/simkl",
  },
  {
    platform: "shikimori",
    name: "Shikimori",
    initials: "SH",
    accent: "bg-purple-600",
    connectHref: "/api/connect/shikimori",
  },
  {
    platform: "mangabaka",
    name: "MangaBaka",
    initials: "MB",
    accent: "bg-teal-600",
    connectHref: "/api/connect/mangabaka",
  },
  {
    platform: "mangaupdates",
    name: "MangaUpdates",
    initials: "MU",
    accent: "bg-orange-600",
    // Posted to by the inline credential form (no redirect flow exists).
    connectHref: "/api/connect/mangaupdates",
  },
] as const;

// Server action: invalidate the session and return to the landing page.
async function handleSignOut() {
  "use server";
  await signOut({ redirectTo: "/" });
}

export default async function DashboardPage({
  searchParams,
}: {
  // Next 15+ exposes searchParams as a Promise in server components.
  // connectError: flash from POST /api/connect/kitsu after a failed
  // exchange (generic copy — never a provider payload).
  searchParams: Promise<{ connected?: string; connectError?: string }>;
}) {
  const session = await auth();

  // Unauthenticated visitors get sent to the landing page. The ?from=
  // marker tells the landing page NOT to bounce back here — without it a
  // flaky session (null here / present there) loops forever
  // (ERR_TOO_MANY_REDIRECTS in production).
  if (!session) {
    redirect("/?from=dashboard");
  }

  const userId = session.user?.id;
  if (!userId) {
    // Session cookie exists but carries no user id (adapter/session edge
    // case). NEVER redirect from this state — landing ⇄ dashboard
    // redirects here were the production loop. Render an inline recovery
    // card instead: sign out, sign back in, the id repopulates.
    return (
      <div className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8">
        <div className="max-w-md mx-auto mt-16 bg-gray-900 border border-amber-900/60 rounded-xl p-6 shadow-xl shadow-black/20 text-center">
          <p className="text-4xl mb-3" aria-hidden>
            ⚠️
          </p>
          <h1 className="text-xl font-semibold mb-2">
            Session needs a refresh
          </h1>
          <p className="text-sm text-gray-400 mb-6">
            You&apos;re signed in, but this session has no user id yet — usually
            after a database or auth-secret change. Signing out and back in
            fixes it.
          </p>
          <form action={handleSignOut}>
            <button
              type="submit"
              className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-5 py-2.5 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              Sign out and sign in again
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Unified read (raw SQL with Prisma fallback — see lib/trackers.ts),
  // plus server-side initial data for the feed and queue widgets so both
  // render fully on first paint (no fetch-in-effect on the client).
  const [trackers, history, activityCount] = await Promise.all([
    getConnectedTrackers(userId),
    getSyncHistorySafe(userId),
    // True total for the stat card — the feed above is capped at 10 rows,
    // so history.length would under-report for active accounts.
    getSyncActivityCountSafe(userId),
  ]);
  const connectedSet = new Set(trackers.map((t) => t.platform));
  const usernameFor = (platform: string) =>
    trackers.find((t) => t.platform === platform)?.username;
  const initialResolved = listResolved(userId);

  // Library record summary for the dashboard card. A pre-migration
  // deployment (library tables absent) reports null → card hides; the
  // /library page explains the fix in that state.
  let libraryStats: {
    total: number;
    anime: number;
    manga: number;
    active: number;
    completed: number;
    conflicts: number;
  } | null = null;
  try {
    const entries = await getLibrary(userId);
    libraryStats = {
      total: entries.length,
      anime: entries.filter((e) => e.kind === "anime").length,
      manga: entries.filter((e) => e.kind === "manga").length,
      active: entries.filter((e) => e.status === "watching").length,
      completed: entries.filter((e) => e.status === "completed").length,
      conflicts: entries.filter((e) => e.needsDecision).length,
    };
  } catch (err) {
    if (!(err instanceof LibraryStoreError)) throw err;
  }

  // ?connected=<platform> is appended by OAuth callbacks after a successful
  // link — surface a confirmation banner for it.
  const { connected, connectError } = await searchParams;
  const justConnected =
    connected && TRACKERS.some((t) => t.platform === connected)
      ? TRACKERS.find((t) => t.platform === connected)!
      : null;

  return (
    <div
      id="main"
      tabIndex={-1}
      className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8 outline-none"
    >
      <div className="max-w-4xl mx-auto">
        {/* ── Header ─────────────────────────────────────────────── */}
        <header className="flex flex-wrap justify-between items-center gap-4 border-b border-gray-800 pb-6 mb-6 sm:mb-8">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">
              Otaku Sync Dashboard
            </h1>
            <p className="text-gray-400 mt-1 text-sm sm:text-base truncate">
              Logged in as {session.user?.name ?? "unknown user"}
            </p>
          </div>

          {/* flex-wrap: on narrow phones the four controls wrap to a
              second row instead of overflowing the viewport (320px) */}
          <div className="flex flex-wrap items-center justify-end gap-3">
            {/* Sign-out: server action posted via a plain form */}
            <form action={handleSignOut}>
              <button
                type="submit"
                className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
              >
                Sign out
              </button>
            </form>

            {session.user?.image && (
              <Image
                src={session.user.image}
                alt="Your avatar"
                width={48}
                height={48}
                priority
                className="w-12 h-12 rounded-full border border-gray-700 shadow-sm bg-gray-900"
              />
            )}

            {/* Discover — catalog search + add (the "find something new" flow) */}
            <Link
              href="/discover"
              className="text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg transition-colors"
            >
              Discover
            </Link>

            {/* Library — the watch/read record (hierarchy sync) */}
            <Link
              href="/library"
              className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
            >
              Library
            </Link>

            {/* Status — public health page; internal route → Next Link */}
            <Link
              href="/status"
              className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
            >
              Status
            </Link>

            {/* Settings shortcut — internal route, Next Link is correct */}
            <Link
              href="/settings"
              className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
            >
              Settings
            </Link>
          </div>
        </header>

        {/* ── Kitsu exchange failure flash ────────────────────────── */}
        {/* POST /api/connect/kitsu redirects back with ?connectError=
            after a rejected password grant, rate limit, or provider
            outage — generic copy only (payloads stay server-side). */}
        {connectError === "kitsu" && (
          <div
            role="alert"
            className="mb-6 flex items-center gap-3 bg-red-950/60 border border-red-900 text-red-300 px-4 py-3 rounded-lg text-sm"
          >
            <span aria-hidden className="text-base">
              ⚠️
            </span>
            <span>
              Couldn&apos;t connect Kitsu — check your Kitsu email/username and
              password, then try again. (Attempts are rate-limited for a
              minute.)
            </span>
          </div>
        )}

        {/* ── OAuth success banner ───────────────────────────────── */}
        {justConnected && (
          <div
            role="status"
            className="mb-6 flex items-center gap-3 bg-emerald-950/60 border border-emerald-800 text-emerald-300 px-4 py-3 rounded-lg text-sm"
          >
            <span aria-hidden className="text-base">
              ✅
            </span>
            <span>
              <strong>{justConnected.name}</strong> connected successfully —
              progress sync is now enabled for this account.
            </span>
          </div>
        )}

        {/* ── Summary stats ───────────────────────────────────────── */}
        {/* Three at-a-glance cards: connection coverage, activity
            volume, and recency. Data already fetched above — zero extra
            queries. Grid is 2-up on phones, 3-up from lg (mobile first). */}
        <section
          aria-label="Sync summary"
          className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 mb-6"
        >
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 shadow-xl shadow-black/20">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Trackers connected
            </p>
            <p className="text-xl sm:text-2xl font-display font-bold text-gray-100 mt-1">
              {connectedSet.size}{" "}
              <span className="text-sm font-medium text-gray-500">
                / {TRACKERS.length}
              </span>
            </p>
          </div>
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 shadow-xl shadow-black/20">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Sync events
            </p>
            <p className="text-xl sm:text-2xl font-display font-bold text-gray-100 mt-1">
              {/* null (DB unreachable) renders "—" — never a wrong number */}
              {activityCount ?? "—"}
            </p>
          </div>
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 shadow-xl shadow-black/20 col-span-2 lg:col-span-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Last sync
            </p>
            <p className="text-xl sm:text-2xl font-display font-bold text-gray-100 mt-1">
              {history[0]
                ? new Date(history[0].createdAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })
                : "Never"}
            </p>
          </div>
        </section>

        {/* ── Linked trackers ────────────────────────────────────── */}
        <section className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 shadow-xl shadow-black/20 mb-6">
          <h2 className="text-xl font-semibold mb-2 text-gray-200">
            Linked Trackers
          </h2>
          <p className="text-sm text-gray-400 mb-6">
            Connect your services to synchronize your streaming and reading
            history across platforms automatically.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {TRACKERS.map((tracker) => {
              const isConnected = connectedSet.has(tracker.platform);
              const username = usernameFor(tracker.platform);

              return (
                <div
                  key={tracker.platform}
                  className="flex items-center justify-between gap-3 p-4 bg-gray-950 border border-gray-800 rounded-lg"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div
                      className={`w-12 h-12 ${tracker.accent} rounded-lg flex items-center justify-center font-bold text-white shadow-md shrink-0`}
                      aria-hidden
                    >
                      {tracker.initials}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-medium text-gray-200">
                        {tracker.name}
                      </h3>
                      <p className="text-sm text-gray-400 truncate">
                        {isConnected
                          ? `Connected as ${username ?? "user"}`
                          : "Not connected"}
                      </p>
                    </div>
                  </div>

                  {isConnected ? (
                    <span className="text-xs font-bold text-emerald-400 bg-emerald-950 border border-emerald-800 px-3 py-1.5 rounded-full shrink-0">
                      Active
                    </span>
                  ) : tracker.platform === "kitsu" ? (
                    // Kitsu has no redirect flow — the card opens the
                    // credential form instead of an <a> (lib/kitsu.ts).
                    <KitsuConnectForm variant="dashboard" />
                  ) : tracker.platform === "mangaupdates" ? (
                    // Same credential-form contract as Kitsu — MangaUpdates
                    // has no consent flow either (lib/mangaupdates.ts).
                    <MangaupdatesConnectForm variant="dashboard" />
                  ) : (
                    // Plain <a> on purpose: these routes redirect to external
                    // OAuth providers, so they must leave the Next router
                    // (never <Link> — see the RSC fetch rule).
                    <a
                      href={tracker.connectHref}
                      className="text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white px-5 py-2 rounded-lg transition-colors shadow-md shrink-0 focus-visible:ring-2 focus-visible:ring-indigo-400"
                    >
                      Connect
                    </a>
                  )}
                </div>
              );
            })}
          </div>

          {/* ── Library record summary ─────────────────────────────── */}
          {/* One-line pulse of the watch/read record with a shortcut to
              the full /library view (filters, conflicts, hierarchy). */}
          {libraryStats && (
            <div className="mt-6 p-4 bg-gray-950 border border-gray-800 rounded-lg flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="font-medium text-gray-200">Your library</h3>
                <p className="text-sm text-gray-400 mt-0.5">
                  {libraryStats.total === 0
                    ? "No records yet — import your platforms to build it."
                    : `${libraryStats.total} titles · ${libraryStats.anime} anime · ${libraryStats.manga} manga · ${libraryStats.active} watching/reading · ${libraryStats.completed} completed`}
                </p>
                {libraryStats.conflicts > 0 && (
                  <p className="text-xs text-amber-400 mt-1">
                    {libraryStats.conflicts}{" "}
                    {libraryStats.conflicts === 1
                      ? "title needs"
                      : "titles need"}{" "}
                    a decision — two services disagree.
                  </p>
                )}
              </div>
              <Link
                href="/library"
                className="text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white px-5 py-2 rounded-lg transition-colors shadow-md shrink-0 focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                Open library →
              </Link>
            </div>
          )}

          {/* Developer tools: webhook simulator (AniList) + offline queue */}
          <TestSyncButton isConnected={connectedSet.has("anilist")} />
          <QueuePlayground initialResolved={initialResolved} />
        </section>

        {/* ── Sync history feed ──────────────────────────────────── */}
        <SyncActivityFeed initialActivities={history} />
      </div>
    </div>
  );
}
