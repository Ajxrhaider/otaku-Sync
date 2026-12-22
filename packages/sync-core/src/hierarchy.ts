// packages/sync-core/src/hierarchy.ts
//
// Platform authority hierarchy — "which platform is more correct", resolved
// SEPARATELY for anime and manga, and overridable per user and per library
// entry (the user's own order always beats the shipped default; an entry's
// custom order beats the user's).
//
// The hierarchy is a TIEBREAK, not a dictator: the library merge accepts the
// newest update it sees, and only when timestamps are equal — or one side has
// no usable timestamp — does authority decide who is right. When authority
// also cannot decide (both platforms unranked), the merge escalates to the
// user ("which of these is more correct?") instead of guessing.
//
// Shipped defaults (the product owner's own preference, 2026-12-18):
//   anime: MAL first; manga: "same with anime" — MAL first, then the
//   manga-native databases. Every user can reorder both in the UI.

import type { MediaKind, Platform } from "./types.ts";

/** Most-correct first. AniDB / Anime-Planet have no write adapter — out. */
export const DEFAULT_HIERARCHIES: Record<MediaKind, readonly Platform[]> = {
  anime: ["myanimelist", "anilist", "shikimori", "kitsu", "simkl"],
  manga: [
    "myanimelist",
    "anilist",
    "mangaupdates",
    "mangabaka",
    "kitsu",
    "shikimori",
  ],
};

/**
 * Normalize a user/entry preference into a full hierarchy: keep only known
 * platforms, dedupe, then append any default entries the preference omitted
 * (in default order) so every connected platform has a rank. An empty or
 * unknown-only preference falls back to the defaults entirely.
 */
function normalize(
  base: readonly Platform[],
  preferred: readonly string[] | null | undefined,
): Platform[] {
  if (!preferred || preferred.length === 0) return [...base];
  const seen = new Set<string>();
  const out: Platform[] = [];
  for (const p of preferred) {
    if (base.includes(p as Platform) && !seen.has(p)) {
      seen.add(p);
      out.push(p as Platform);
    }
  }
  if (out.length === 0) return [...base];
  for (const p of base) if (!seen.has(p)) out.push(p);
  return out;
}

/**
 * Resolve the effective hierarchy for one library decision:
 * shipped default ← user preference ← entry-specific override.
 */
export function resolveHierarchy(
  kind: MediaKind,
  userPreference?: readonly string[] | null,
  entryPreference?: readonly string[] | null,
): Platform[] {
  const withUser = normalize(DEFAULT_HIERARCHIES[kind], userPreference);
  return normalize(withUser, entryPreference);
}

/**
 * Rank of a platform in the hierarchy: 0 = most correct. Platforms absent
 * from the hierarchy (anidb, anime-planet, unknown future platforms) get
 * `hierarchy.length` — the least-correct rank, tied with each other so an
 * unranked-vs-unranked conflict escalates to the user rather than guessing.
 */
export function authorityIndex(
  hierarchy: readonly Platform[],
  platform: string,
): number {
  const i = hierarchy.indexOf(platform as Platform);
  return i === -1 ? hierarchy.length : i;
}

/**
 * Which of two platforms is more correct under this hierarchy.
 * "tie" = same platform, or both unranked (caller should escalate).
 */
export function moreCorrect(
  hierarchy: readonly Platform[],
  a: string,
  b: string,
): "a" | "b" | "tie" {
  if (a === b) return "tie";
  const ra = authorityIndex(hierarchy, a);
  const rb = authorityIndex(hierarchy, b);
  if (ra === rb) return "tie";
  return ra < rb ? "a" : "b";
}
