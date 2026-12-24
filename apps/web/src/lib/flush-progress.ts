// apps/web/src/lib/flush-progress.ts
//
// In-memory progress for POST /api/sync/queue/flush — the batch "sync"
// that drains the offline queue through the real push dispatcher. The
// dashboard polls GET /api/sync/queue/progress while its flush POST is
// in flight (same pattern as lib/library/progress.ts for imports;
// kept separate so the two UIs never share shape). One process: dev
// and single-node deploys share the map; a cold instance on serverless
// reads as `stale` and the client falls back to its own spinner until
// the POST resolves. Counters only — never credentials.

export interface FlushProgress {
  phase: "running" | "done";
  /** Merged mutations in this flush's plan (known upfront). */
  total: number;
  /** Attempts pushed so far (ok + failed). */
  done: number;
  ok: number;
  failed: number;
  /** Platform of the mutation currently being pushed. */
  currentPlatform: string | null;
  startedAt: number;
  updatedAt: number;
}

const runs = new Map<string, FlushProgress>();

export function startFlushProgress(userId: string, total: number): void {
  runs.set(userId, {
    phase: "running",
    total,
    done: 0,
    ok: 0,
    failed: 0,
    currentPlatform: null,
    startedAt: Date.now(),
    updatedAt: Date.now(),
  });
}

export function patchFlushProgress(
  userId: string,
  patch: Partial<FlushProgress>,
): void {
  const current = runs.get(userId);
  if (!current) return; // no active flush — nothing to report
  runs.set(userId, { ...current, ...patch, updatedAt: Date.now() });
}

export function getFlushProgress(userId: string): FlushProgress | null {
  return runs.get(userId) ?? null;
}

export function finishFlushProgress(userId: string): void {
  patchFlushProgress(userId, { phase: "done", currentPlatform: null });
}

/** A run nobody patched recently is dead — pure for tests. */
export function isFlushStale(
  progress: FlushProgress | null,
  now: number,
  maxAgeMs = 30_000,
): boolean {
  if (!progress) return true;
  return now - progress.updatedAt > maxAgeMs;
}
