// apps/web/src/components/SyncActivityFeed.tsx
//
// Client component rendering the user's recent sync activity with a manual
// refresh control, per-platform filter chips, and a CSV export of whatever
// is currently visible. Initial rows arrive as PROPS from the dashboard
// server component (no fetch-in-effect on mount — keeps first paint instant
// and satisfies React's set-state-in-effect rule); the Refresh button
// re-queries GET /api/sync/history from the browser.
"use client";

import { useCallback, useState } from "react";
import type { SyncHistoryEntry } from "@/lib/sync-history";

// Platform filter — lowercase values match SyncHistoryEntry.platform.
type PlatformFilter = "all" | "anilist" | "myanimelist";

// Filter chips rendered above the feed (data-driven so adding a tracker
// later means adding one array entry, not another hardcoded button).
const FILTERS: ReadonlyArray<{ value: PlatformFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "anilist", label: "AniList" },
  { value: "myanimelist", label: "MyAnimeList" },
];

// RFC-4180-ish CSV cell: wrap in quotes, double embedded quotes. Keeps
// titles with commas/quotes from breaking spreadsheet imports.
function csvCell(value: unknown): string {
  const text = value == null ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export default function SyncActivityFeed({
  initialActivities,
}: {
  initialActivities: SyncHistoryEntry[];
}) {
  const [activities, setActivities] =
    useState<SyncHistoryEntry[]>(initialActivities);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PlatformFilter>("all");

  // Rows the chips + CSV export operate on (client-side only — the full
  // dataset is already in memory from props/refresh).
  const visible =
    filter === "all"
      ? activities
      : activities.filter((a) => a.platform.toLowerCase() === filter);

  // Manual refresh (event handler — synchronous spinner flip is fine here).
  // Failures surface as an error message instead of a silently empty feed.
  const fetchHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/sync/history");
      if (res.ok) {
        const data = await res.json();
        setActivities(Array.isArray(data) ? data : []);
      } else if (res.status === 401) {
        setError("Your session expired — sign in again to view history.");
      } else {
        setError("Could not load sync history right now.");
      }
    } catch (err) {
      console.error("Failed to fetch sync audit logs:", err);
      setError("Network error while loading sync history.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Export the VISIBLE rows as CSV — client-side Blob, no server round
  // trip, works offline. Filename carries the date for tidy downloads.
  const exportCsv = useCallback(() => {
    const header = ["date", "platform", "title", "fromEpisode", "toEpisode"];
    const lines = [header.map(csvCell).join(",")];
    for (const row of visible) {
      lines.push(
        [
          new Date(row.createdAt).toISOString(),
          row.platform,
          row.title,
          row.fromEpisode,
          row.toEpisode,
        ]
          .map(csvCell)
          .join(","),
      );
    }
    const blob = new Blob([lines.join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `otaku-sync-history-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url); // release memory immediately after the click
  }, [visible]);

  if (loading) {
    // Skeleton placeholder while a manual refresh is in flight.
    return (
      <div
        className="w-full bg-zinc-900 border border-zinc-800 rounded-xl p-6 animate-pulse"
        aria-busy
        aria-label="Loading sync history"
      >
        <div className="h-5 bg-zinc-800 w-1/4 rounded mb-4" />
        <div className="space-y-3">
          <div className="h-12 bg-zinc-800 rounded" />
          <div className="h-12 bg-zinc-800 rounded" />
        </div>
      </div>
    );
  }

  return (
    <div className="w-full bg-zinc-900 border border-zinc-800 rounded-xl p-4 sm:p-6 shadow-xl">
      {/* flex-wrap keeps chips + buttons reachable on narrow phones —
          they drop below the heading instead of overflowing horizontally */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h3 className="text-lg font-bold text-zinc-100">Sync Audit Trail</h3>
          <p className="text-xs text-zinc-400">
            Recent automated pipeline execution logs
          </p>
        </div>
        {/* Controls: platform filter chips + refresh + CSV export —
            chips and export both operate on the locally filtered rows. */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter by platform"
            className="flex bg-zinc-950 border border-zinc-800 rounded-md overflow-hidden"
          >
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={filter === f.value}
                onClick={() => setFilter(f.value)}
                className={`text-xs px-2.5 py-1.5 transition-colors ${
                  filter === f.value
                    ? "bg-indigo-600 text-white font-semibold"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={exportCsv}
            disabled={visible.length === 0}
            title="Download the visible rows as CSV"
            className="text-xs bg-zinc-800 hover:bg-zinc-700 disabled:bg-zinc-900 disabled:text-zinc-600 text-zinc-300 px-3 py-1.5 rounded-md transition-all border border-zinc-700"
          >
            Export CSV
          </button>
          {/* Refresh control — re-triggers the fetch above */}
          <button
            type="button"
            onClick={fetchHistory}
            className="text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-3 py-1.5 rounded-md transition-all border border-zinc-700"
          >
            Refresh Feed
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="text-center py-6 border border-dashed border-red-900 rounded-lg mb-2"
        >
          <p className="text-sm text-red-400">{error}</p>
        </div>
      )}

      {/* Empty states distinguish "no data at all" from "filter matched
          nothing" so the chips never look broken. */}
      {!error && activities.length === 0 && (
        <div className="text-center py-8 border border-dashed border-zinc-800 rounded-lg">
          <p className="text-sm text-zinc-500">
            No cross-platform sync updates recorded yet.
          </p>
        </div>
      )}

      {!error && activities.length > 0 && visible.length === 0 && (
        <div className="text-center py-8 border border-dashed border-zinc-800 rounded-lg">
          <p className="text-sm text-zinc-500">
            No {filter === "myanimelist" ? "MyAnimeList" : "AniList"} activity
            yet — pick another filter.
          </p>
        </div>
      )}

      {!error && visible.length > 0 && (
        <div className="divide-y divide-zinc-800 max-h-[400px] overflow-y-auto pr-1">
          {visible.map((log) => (
            <div
              key={log.id}
              className="py-3.5 flex items-center justify-between gap-3 first:pt-0 last:pb-0"
            >
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-sm font-semibold text-zinc-200 line-clamp-1">
                  {log.title}
                </span>
                <span className="text-xs text-zinc-500">
                  {new Date(log.createdAt).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {/* Progress indicator badge: from → to episode */}
                <div className="text-right flex flex-col items-end">
                  <span className="text-xs font-mono text-zinc-400 bg-zinc-950 px-2 py-0.5 rounded border border-zinc-800">
                    Ep. {log.fromEpisode} →{" "}
                    <b className="text-emerald-400">{log.toEpisode}</b>
                  </span>
                  <span className="text-[10px] text-zinc-500 uppercase mt-0.5 tracking-wider">
                    Progress Bump
                  </span>
                </div>

                {/* Platform badge — colour-coded per target tracker */}
                <span
                  className={`text-[11px] font-bold px-2.5 py-1 rounded-md border ${
                    log.platform.toLowerCase() === "myanimelist"
                      ? "bg-blue-950/40 text-blue-400 border-blue-900/50"
                      : "bg-purple-950/40 text-purple-400 border-purple-900/50"
                  }`}
                >
                  {log.platform.toLowerCase() === "myanimelist"
                    ? "MyAnimeList"
                    : "AniList"}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
