// apps/web/src/components/SyncActivityFeed.tsx
//
// Client component rendering the user's recent sync activity with a manual
// refresh control. Initial rows arrive as PROPS from the dashboard server
// component (no fetch-in-effect on mount — keeps first paint instant and
// satisfies React's set-state-in-effect rule); the Refresh button re-queries
// GET /api/sync/history from the browser.
"use client";

import { useCallback, useState } from "react";
import type { SyncHistoryEntry } from "@/lib/sync-history";

export default function SyncActivityFeed({
  initialActivities,
}: {
  initialActivities: SyncHistoryEntry[];
}) {
  const [activities, setActivities] = useState<SyncHistoryEntry[]>(
    initialActivities,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      <div className="flex items-center justify-between gap-3 mb-6">
        <div>
          <h3 className="text-lg font-bold text-zinc-100">Sync Audit Trail</h3>
          <p className="text-xs text-zinc-400">
            Recent automated pipeline execution logs
          </p>
        </div>
        {/* Refresh control — re-triggers the fetch above */}
        <button
          type="button"
          onClick={fetchHistory}
          className="text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-3 py-1.5 rounded-md transition-all border border-zinc-700 shrink-0"
        >
          Refresh Feed
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="text-center py-6 border border-dashed border-red-900 rounded-lg mb-2"
        >
          <p className="text-sm text-red-400">{error}</p>
        </div>
      )}

      {!error && activities.length === 0 && (
        <div className="text-center py-8 border border-dashed border-zinc-800 rounded-lg">
          <p className="text-sm text-zinc-500">
            No cross-platform sync updates recorded yet.
          </p>
        </div>
      )}

      {!error && activities.length > 0 && (
        <div className="divide-y divide-zinc-800 max-h-[400px] overflow-y-auto pr-1">
          {activities.map((log) => (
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
