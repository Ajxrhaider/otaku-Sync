// apps/web/src/lib/library/merge.ts
//
// The library's conflict policy — pure, no I/O. The rule the product owner
// chose sits BETWEEN "newest update wins" and "strict hierarchy":
//
//   1. First snapshot for a title            → adopt.
//   2. Same platform re-sent                 → adopt (it owns the record).
//   3. Usable provider timestamps, clearly
//      different (> tolerance)               → NEWEST wins, full stop.
//   4. Timestamps equal, missing, or within
//      the tolerance window                  → HIERARCHY breaks the tie
//      (user's order, then the entry's, then MAL-first defaults).
//   5. Hierarchy also ties (both platforms
//      unranked)                             → ESCALATE: needsDecision,
//      the UI asks "which is more correct?".
//
// Escalation never mutates the canonical fields — the candidate snapshot is
// still stored on the entry so the UI can show both sides side by side.
import type { Platform, WatchStatus } from "@otaku-sync/sync-core";
import { moreCorrect } from "@otaku-sync/sync-core";

/** One platform's current say about a title. */
export interface PlatformSnapshot {
  platform: string;
  status?: WatchStatus | null;
  episode?: number | null;
  chapter?: number | null;
  volume?: number | null;
  score?: number | null;
  /** Provider's per-item updated_at when it has one (null = unknown). */
  progressAt?: string | null;
}

/** The entry's canonical record (merge winner). */
export interface CanonicalRecord extends PlatformSnapshot {
  platform: string;
  progressAt: string | null;
}

export interface MergeDecision {
  /** Whether the incoming snapshot becomes the canonical record. */
  adopt: boolean;
  /** True when neither recency nor hierarchy could decide — ask the user. */
  needsDecision: boolean;
}

/** Two timestamps closer than this are "the same moment" for tie-breaking. */
export const TIE_TOLERANCE_MS = 1_000;

function parse(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/**
 * Decide whether `incoming` replaces `current` as the canonical record.
 * `hierarchy` must already be resolved for this entry (entry override >
 * user preference > shipped default).
 */
export function mergeSnapshot(
  current: CanonicalRecord | null,
  incoming: PlatformSnapshot,
  hierarchy: readonly Platform[],
): MergeDecision {
  // 1. First say about this title.
  if (!current) return { adopt: true, needsDecision: false };

  // 2. The canonical's own platform re-reporting (re-import, push echo).
  if (current.platform === incoming.platform) {
    return { adopt: true, needsDecision: false };
  }

  const tIn = parse(incoming.progressAt);
  const tCur = parse(current.progressAt);

  // 3. Both sides have usable, clearly different timestamps → newest wins.
  if (tIn !== null && tCur !== null) {
    const delta = tIn - tCur;
    if (delta > TIE_TOLERANCE_MS) return { adopt: true, needsDecision: false };
    if (delta < -TIE_TOLERANCE_MS)
      return { adopt: false, needsDecision: false };
    // within tolerance → fall through to hierarchy
  }

  // 4. Tie / unknown timestamps → hierarchy decides.
  const verdict = moreCorrect(hierarchy, incoming.platform, current.platform);
  if (verdict === "a") return { adopt: true, needsDecision: false };
  if (verdict === "b") return { adopt: false, needsDecision: false };

  // 5. Neither recency nor authority can decide → the user decides.
  return { adopt: false, needsDecision: true };
}

/**
 * The canonical fields to write when a snapshot is adopted. Score and
 * progress pass through as-is; a null field in the snapshot is what that
 * platform genuinely says (providers omit fields they don't track).
 */
export function canonicalFrom(snapshot: PlatformSnapshot): CanonicalRecord {
  return {
    platform: snapshot.platform,
    status: snapshot.status ?? null,
    episode: snapshot.episode ?? null,
    chapter: snapshot.chapter ?? null,
    volume: snapshot.volume ?? null,
    score: snapshot.score ?? null,
    progressAt: snapshot.progressAt ?? null,
  };
}
