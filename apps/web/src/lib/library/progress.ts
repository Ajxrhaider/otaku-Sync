// Pure progress-stepping math for the library's quick controls (the
// −/+ stepper next to every card's progress readout). Kept out of the
// component so the clamp rules are unit-testable: never below 0, never
// above the known total, and an unknown total (null/0 — several
// trackers report 0 for "unpublished") means "no upper bound" rather
// than "locked at zero". A missing current value counts as 0, so the
// first "+" from an untracked entry lands on 1.

/** Next progress value after stepping `delta` (−1 or +1) from `current`. */
export function stepProgress(
  current: number | null,
  total: number | null,
  delta: 1 | -1,
): number {
  const base = current ?? 0;
  const upper = total != null && total > 0 ? total : Number.POSITIVE_INFINITY;
  return Math.min(Math.max(base + delta, 0), upper);
}

// ═══ Import-run progress (added turn 51) ═══
// Live counters for the import bar — see route api/library/import/progress.

export interface ImportPlatformProgress {
  platform: string;
  fetched: number;
  ingested: number;
  conflicts: number;
  done: boolean;
  error?: string;
}

export interface ImportProgress {
  phase: "fetching" | "ingesting" | "done";
  /** Platform currently being fetched/ingested. */
  currentPlatform: string | null;
  platforms: ImportPlatformProgress[];
  /** Sum of fetched items across finished fetches (grows per platform). */
  itemsTotal: number;
  /** Sum of ingested items across all platforms. */
  itemsDone: number;
  startedAt: number;
  updatedAt: number;
}

const runs = new Map<string, ImportProgress>();

/** Begin a fresh run for the user (replaces any previous one). */
export function startImportProgress(userId: string): void {
  runs.set(userId, {
    phase: "fetching",
    currentPlatform: null,
    platforms: [],
    itemsTotal: 0,
    itemsDone: 0,
    startedAt: Date.now(),
    updatedAt: Date.now(),
  });
}

/** Merge a patch into the user's run and stamp updatedAt. */
export function patchImportProgress(
  userId: string,
  patch: Partial<ImportProgress>,
): void {
  const current = runs.get(userId);
  if (!current) return;
  runs.set(userId, { ...current, ...patch, updatedAt: Date.now() });
}

/** Mark one platform entry (created on first sight). */
export function patchPlatformProgress(
  userId: string,
  platform: string,
  patch: Partial<ImportPlatformProgress>,
): void {
  const current = runs.get(userId);
  if (!current) return;
  const platforms = current.platforms.map((p) =>
    p.platform === platform ? { ...p, ...patch } : p,
  );
  if (!platforms.some((p) => p.platform === platform)) {
    platforms.push({
      platform,
      fetched: 0,
      ingested: 0,
      conflicts: 0,
      done: false,
      ...patch,
    });
  }
  runs.set(userId, { ...current, platforms, updatedAt: Date.now() });
}

export function getImportProgress(userId: string): ImportProgress | null {
  return runs.get(userId) ?? null;
}

/** Run finished — keep the final numbers briefly, then it goes stale. */
export function finishImportProgress(userId: string): void {
  patchImportProgress(userId, { phase: "done", currentPlatform: null });
}

/**
 * A run nobody has patched recently is dead (crashed server, recycled
 * instance) — the client must not wait on it forever. Pure for tests.
 */
export function isStale(
  progress: ImportProgress | null,
  now: number,
  maxAgeMs = 30_000,
): boolean {
  if (!progress) return true;
  return now - progress.updatedAt > maxAgeMs;
}
