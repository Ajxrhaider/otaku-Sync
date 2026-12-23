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
