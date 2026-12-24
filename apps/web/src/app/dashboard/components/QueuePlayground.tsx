// apps/web/src/app/dashboard/components/QueuePlayground.tsx
//
// Interactive demo of the offline-first sync queue from
// @otaku-sync/sync-core: submit progress mutations the way a mobile or
// desktop client would while offline, then watch the timestamp-driven
// per-field conflict resolution reconcile them.
//
// The initial resolved view arrives as PROPS from the dashboard server
// component (which reads the same in-memory store the API route writes to),
// so mounting needs no fetch-in-effect. Subsequent actions re-query
// GET /api/sync/queue from the browser. Storage contract for the queue
// itself: in-memory per instance — see lib/sync-queue.ts.
"use client";

import { useRef, useState } from "react";
import type { FlushProgress } from "@/lib/flush-progress";
import {
  PLATFORMS,
  type Platform,
  type ResolvedProgress,
} from "@otaku-sync/sync-core";

export function QueuePlayground({
  initialResolved,
}: {
  initialResolved: ResolvedProgress[];
}) {
  const [resolved, setResolved] = useState<ResolvedProgress[]>(initialResolved);
  const [status, setStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** Live flush counters — polled while the flush POST is in flight. */
  const [flushProgress, setFlushProgress] = useState<FlushProgress | null>(
    null,
  );
  const flushTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  // Form state — defaults create a realistic first mutation.
  const [platform, setPlatform] = useState<Platform>("anilist");
  const [externalId, setExternalId] = useState("16498");
  const [kind, setKind] = useState<"anime" | "manga">("anime");
  const [episode, setEpisode] = useState(1);
  const [chapter, setChapter] = useState(42);

  // Pull the latest resolved view after an action (browser-side refresh).
  const refresh = async () => {
    try {
      const res = await fetch("/api/sync/queue");
      if (res.ok) {
        const data = await res.json();
        setResolved(Array.isArray(data.resolved) ? data.resolved : []);
      }
    } catch (err) {
      console.error("[QueuePlayground] refresh failed:", err);
    }
  };

  // POST a mutation built exactly like a real offline-queue entry.
  const submit = async (set: Record<string, number>) => {
    setSubmitting(true);
    setStatus(null);
    try {
      const res = await fetch("/api/sync/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: crypto.randomUUID(),
          platform,
          externalId,
          kind,
          surface: "web",
          // Real clients stamp the moment the edit happened on-device;
          // this playground stamps "now" so the latest submit wins.
          updatedAt: new Date().toISOString(),
          set,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setStatus("Mutation queued and resolved ✓");
        await refresh();
      } else {
        // Zod validation errors come back as a readable message.
        setStatus(data?.error ?? `Rejected (HTTP ${res.status}).`);
      }
    } catch (err) {
      setStatus("Network error — mutation not sent.");
      console.error("[QueuePlayground] submit failed:", err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-8 pt-6 border-t border-gray-800">
      <h3 className="text-lg font-medium text-gray-200 mb-2">
        Offline Queue Playground
      </h3>
      <p className="text-sm text-gray-400 mb-4">
        Queue a progress mutation like an offline device would — the resolver
        merges per field by timestamp (later write wins per field, never per
        record). Try queuing a <em>chapter</em> update and an <em>episode</em>{" "}
        update back-to-back: both survive.
      </p>

      {/* Mutation builder — compact grid that stacks on mobile */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
        <label className="flex flex-col gap-1 text-xs text-gray-400">
          Platform
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value as Platform)}
            className="bg-gray-950 border border-gray-800 text-gray-200 rounded-lg px-2 py-2 text-sm"
          >
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-400">
          Media ID
          <input
            value={externalId}
            onChange={(e) => setExternalId(e.target.value)}
            inputMode="numeric"
            className="bg-gray-950 border border-gray-800 text-gray-200 rounded-lg px-2 py-2 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-400">
          Kind
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as "anime" | "manga")}
            className="bg-gray-950 border border-gray-800 text-gray-200 rounded-lg px-2 py-2 text-sm"
          >
            <option value="anime">anime</option>
            <option value="manga">manga</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-400">
          Episode
          <input
            type="number"
            min={1}
            value={episode}
            onChange={(e) => setEpisode(Number(e.target.value))}
            className="bg-gray-950 border border-gray-800 text-gray-200 rounded-lg px-2 py-2 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-400">
          Chapter
          <input
            type="number"
            min={1}
            value={chapter}
            onChange={(e) => setChapter(Number(e.target.value))}
            className="bg-gray-950 border border-gray-800 text-gray-200 rounded-lg px-2 py-2 text-sm"
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-3 mb-4">
        <button
          type="button"
          disabled={submitting}
          onClick={() => submit({ episode })}
          className="bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-950 disabled:text-gray-500 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
        >
          Queue episode {episode}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => submit({ chapter })}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-950 disabled:text-gray-500 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
        >
          Queue chapter {chapter}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={async () => {
            // Guarded like the other controls: disable while in flight and
            // surface failures inline instead of claiming success blindly.
            if (submitting) return;
            setSubmitting(true);
            setStatus(null);
            try {
              const res = await fetch("/api/sync/queue", { method: "DELETE" });
              if (res.ok) {
                setStatus("Queue cleared.");
                await refresh();
              } else {
                setStatus(`Clear failed (HTTP ${res.status}).`);
              }
            } catch (err) {
              setStatus("Network error — queue not cleared.");
              console.error("[QueuePlayground] clear failed:", err);
            } finally {
              setSubmitting(false);
            }
          }}
          className="bg-gray-800 hover:bg-gray-700 disabled:bg-gray-900 disabled:text-gray-600 text-gray-300 text-sm font-semibold px-4 py-2 rounded-lg border border-gray-700 transition-colors"
        >
          Clear queue
        </button>
        <button
          type="button"
          disabled={submitting || resolved.length === 0}
          onClick={async () => {
            // Drain the reconciled queue through the real push dispatcher:
            // one merged write per title; failures stay queued for retry.
            if (submitting) return;
            setSubmitting(true);
            setStatus(null);
            setFlushProgress(null);
            // Poll live counters while the POST drains the queue — the
            // bar shows per-title progress instead of a dead button.
            if (flushTimer.current) clearInterval(flushTimer.current);
            flushTimer.current = setInterval(() => {
              void fetch("/api/sync/queue/progress")
                .then((r) => (r.ok ? r.json() : null))
                .then((data: { progress?: FlushProgress } | null) => {
                  if (data?.progress) setFlushProgress(data.progress);
                })
                .catch(() => {
                  /* best-effort — the POST result is authoritative */
                });
            }, 500);
            try {
              const res = await fetch("/api/sync/queue/flush", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: "{}",
              });
              const data = await res.json().catch(() => null);
              if (res.ok) {
                const failed = (data?.outcomes ?? []).filter(
                  (o: { ok: boolean }) => !o.ok,
                );
                setStatus(
                  `Flushed ${data.flushed} title(s) to their platforms${
                    data.kept > 0
                      ? `, ${data.kept} mutation(s) kept for retry${
                          failed.length > 0 ? ` (${failed.length} failed)` : ""
                        }`
                      : " — queue empty."
                  }.`,
                );
                await refresh();
              } else {
                setStatus(`Flush failed (HTTP ${res.status}).`);
              }
            } catch (err) {
              setStatus("Network error — queue not flushed.");
              console.error("[QueuePlayground] flush failed:", err);
            } finally {
              if (flushTimer.current) {
                clearInterval(flushTimer.current);
                flushTimer.current = null;
              }
              setFlushProgress(null);
              setSubmitting(false);
            }
          }}
          className="bg-sky-600 hover:bg-sky-500 disabled:bg-sky-950 disabled:text-gray-500 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
        >
          Flush to platforms
        </button>
      </div>

      {/* ── Sync progress ──────────────────────────────────────────── */}
      {submitting && flushProgress && (
        <div
          role="status"
          aria-live="polite"
          className="mb-3 bg-gray-900 border border-gray-800 rounded-xl p-3"
        >
          {(() => {
            const p = flushProgress;
            const pct =
              p.total > 0
                ? Math.min(99, Math.round((p.done / p.total) * 100))
                : null;
            const label =
              p.phase === "running"
                ? `Syncing ${p.currentPlatform ?? "platforms"} — ${p.done}/${p.total} title(s)${p.failed > 0 ? ` · ${p.failed} failed` : ""}`
                : `Synced ${p.ok}/${p.total} title(s)`;
            return (
              <>
                <div className="flex justify-between text-xs text-gray-400 mb-1.5">
                  <span>{label}</span>
                  {pct !== null && <span>{pct}%</span>}
                </div>
                <div className="h-2 bg-gray-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full bg-sky-500 transition-all duration-300 ${
                      pct === null ? "w-1/3 animate-pulse" : ""
                    }`}
                    style={pct !== null ? { width: `${pct}%` } : undefined}
                  />
                </div>
              </>
            );
          })()}
        </div>
      )}

      {status && (
        <p className="text-xs text-gray-400 mb-3" role="status">
          {status}
        </p>
      )}

      {/* Resolved state readout */}
      {resolved.length === 0 ? (
        <p className="text-xs text-gray-600">Queue is empty.</p>
      ) : (
        <pre className="text-xs bg-gray-950 border border-gray-800 rounded-lg p-3 overflow-x-auto text-emerald-300">
          {JSON.stringify(resolved, null, 2)}
        </pre>
      )}
    </div>
  );
}
