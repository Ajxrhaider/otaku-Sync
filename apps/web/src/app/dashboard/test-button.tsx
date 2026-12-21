// apps/web/src/app/dashboard/test-button.tsx
//
// Developer tool: simulates a webhook payload from a browser extension and
// posts it to /api/sync, which maps the id and pushes the episode update to
// AniList. Results render inline (no alert() dialogs — those are jarring on
// mobile and impossible to copy).
"use client";

import { useState } from "react";

export function TestSyncButton({ isConnected }: { isConnected: boolean }) {
  const [loading, setLoading] = useState(false);
  // Inline result panel state: success payloads and errors render here.
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  // Episode the demo payload will set (Attack on Titan, MAL id 16498).
  const [episode, setEpisode] = useState(1);

  // Tool only renders for connected AniList accounts (server decides).
  if (!isConnected) return null;

  const handleTestSync = async () => {
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Hardcoded demo: Attack on Titan (MAL ID 16498) at the chosen episode.
        body: JSON.stringify({
          sourcePlatform: "mal",
          sourceId: 16498,
          episode,
        }),
      });

      // Route always answers JSON; tolerate proxies that might not.
      const data = await res.json().catch(() => null);

      if (res.ok && data?.success) {
        setResult({
          ok: true,
          text: `Synced to AniList:\n${JSON.stringify(data.data, null, 2)}`,
        });
      } else {
        setResult({
          ok: false,
          text: data?.error ?? `Unexpected response (HTTP ${res.status}).`,
        });
      }
    } catch (error) {
      setResult({
        ok: false,
        text: "Network error — the sync request could not be sent.",
      });
      console.error("[TestSync] request failed:", error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-8 pt-6 border-t border-gray-800">
      <h3 className="text-lg font-medium text-gray-200 mb-2">
        Developer Tools
      </h3>
      <p className="text-sm text-gray-400 mb-4">
        Simulate a webhook payload from a web extension to test the mapping and
        AniList mutation.
      </p>

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
        {/* Episode selector — validated to a sane integer range */}
        <label className="flex items-center gap-2 text-sm text-gray-400">
          Episode
          <input
            type="number"
            min={1}
            max={100000}
            value={episode}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (Number.isInteger(next) && next >= 1 && next <= 100000) {
                setEpisode(next);
              }
            }}
            className="w-24 bg-gray-950 border border-gray-800 text-gray-200 rounded-lg px-3 py-2 text-sm"
          />
        </label>

        <button
          type="button"
          onClick={handleTestSync}
          disabled={loading}
          className="bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-950 disabled:text-gray-500 text-white px-5 py-2.5 rounded-lg font-semibold transition-colors shadow-lg shadow-indigo-900/20 sm:ml-auto"
        >
          {loading ? "Syncing…" : `Test Sync: Attack on Titan (Ep ${episode})`}
        </button>
      </div>

      {/* Inline result panel — success (emerald) or failure (red) */}
      {result && (
        <pre
          className={`mt-4 text-xs rounded-lg border p-3 overflow-x-auto whitespace-pre-wrap break-words ${
            result.ok
              ? "bg-emerald-950/40 border-emerald-900 text-emerald-300"
              : "bg-red-950/40 border-red-900 text-red-300"
          }`}
        >
          {result.text}
        </pre>
      )}
    </div>
  );
}
