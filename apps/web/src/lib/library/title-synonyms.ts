// apps/web/src/lib/library/title-synonyms.ts
//
// Manami anime-offline-database — synonyms + cross-ids for titles.
// A work is often known by different titles on different platforms
// ("Plaything" vs "A Sense of Enjoyment"); matching by exact title
// alone duplicates entries. This module resolves ANY known title of a
// work to its canonical Manami title, its full synonym set, and the
// platform ids parsed from Manami's `sources` URLs — so matchKey
// lookups, mapping resolution, and the run-scoped id index all catch
// cross-platform duplicates.
//
// Data: https://github.com/manami-project/anime-offline-database
// © Manami contributors, licensed ODbL-1.0. Since 2025-25 the dataset
// lives in GitHub *releases* (the `latest` release always carries the
// most recent files) — fetched at runtime, never vendored here.
//
// Failure-soft by contract: network/parse problems return null and
// matching simply falls back to exact-title behavior. Nothing here
// throws into import paths.

import { normalizeTitle } from "./match";

/** Stable download URL — `latest` redirects to the newest release. */
export const MANAMI_DATABASE_URL =
  "https://github.com/manami-project/anime-offline-database/releases/latest/download/anime-offline-database-minified.json";

const TTL_MS = 24 * 60 * 60 * 1000;

/** One anime work: shared by every title that maps to it. */
export interface ManamiGroup {
  /** Normalized Manami main title — the canonical matchKey slug. */
  canonical: string;
  /** Every normalized title in the group (canonical included). */
  titles: string[];
  /** Cross-ids keyed by OUR platform names (myanimelist, anilist, …). */
  ids: Record<string, string>;
}

interface ManamiAnime {
  title?: unknown;
  synonyms?: unknown;
  sources?: unknown;
}

// ── pure: index construction ───────────────────────────────────────

/** Parse our platform ids out of Manami `sources` page URLs. */
export function idsFromSources(sources: string[]): Record<string, string> {
  const ids: Record<string, string> = {};
  const patterns: Array<[RegExp, string]> = [
    [/myanimelist\.net\/anime\/(\d+)/, "myanimelist"],
    [/anilist\.co\/anime\/(\d+)/, "anilist"],
    [/kitsu\.app\/anime\/(\d+)/, "kitsu"],
  ];
  for (const url of sources) {
    for (const [re, platform] of patterns) {
      if (ids[platform]) continue;
      const m = re.exec(url);
      if (m) ids[platform] = m[1];
    }
  }
  return ids;
}

/**
 * Build `normalizedTitle → group` from a parsed Manami document.
 * Every title of a work (main + synonyms) maps to the SAME group
 * object. First writer wins on cross-work collisions (shared
 * normalized titles between different anime — rare, and a coin-flip
 * either way for synonym expansion).
 */
export function buildManamiIndex(doc: {
  data?: unknown;
}): Map<string, ManamiGroup> {
  const index = new Map<string, ManamiGroup>();
  if (!Array.isArray(doc.data)) return index;
  for (const raw of doc.data) {
    if (raw === null || typeof raw !== "object") continue;
    const anime = raw as ManamiAnime;
    if (typeof anime.title !== "string" || anime.title.length === 0) continue;
    const canonical = normalizeTitle(anime.title);
    if (!canonical) continue;
    const synonyms = Array.isArray(anime.synonyms)
      ? anime.synonyms.filter((s): s is string => typeof s === "string")
      : [];
    const sources = Array.isArray(anime.sources)
      ? anime.sources.filter((s): s is string => typeof s === "string")
      : [];
    const group: ManamiGroup = {
      canonical,
      titles: [canonical],
      ids: idsFromSources(sources),
    };
    for (const syn of synonyms) {
      const norm = normalizeTitle(syn);
      if (norm && !group.titles.includes(norm)) group.titles.push(norm);
    }
    // Register every title → group (first work wins on collisions).
    for (const t of group.titles) {
      if (!index.has(t)) index.set(t, group);
    }
  }
  return index;
}

// ── runtime: cached fetch ──────────────────────────────────────────

let cached: { at: number; index: Map<string, ManamiGroup> } | null = null;
let inflight: Promise<Map<string, ManamiGroup> | null> | null = null;

/**
 * The synonym index, fetched at most once per TTL. Returns null when
 * the dataset is unreachable or unparseable — callers must treat
 * null as "no synonyms known" (exact-title behavior), never as an
 * error.
 */
export async function loadManamiIndex(
  fetcher: typeof fetch = fetch,
): Promise<Map<string, ManamiGroup> | null> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.index;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetcher(MANAMI_DATABASE_URL, { cache: "no-store" });
      if (!res.ok) return null;
      const body: unknown = await res.json();
      const index = buildManamiIndex((body ?? {}) as { data?: unknown });
      if (index.size === 0) return null;
      cached = { at: Date.now(), index };
      return index;
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/**
 * Resolve ANY title to its Manami group, or null when the dataset is
 * unavailable or the title is unknown. Input may be raw or already
 * normalized (normalizeTitle is idempotent).
 */
export async function manamiLookup(
  title: string,
  fetcher: typeof fetch = fetch,
): Promise<ManamiGroup | null> {
  const index = await loadManamiIndex(fetcher);
  if (!index) return null;
  return index.get(normalizeTitle(title)) ?? null;
}

/** Test hook — clears the module cache between cases. */
export function resetManamiIndexForTests(): void {
  cached = null;
  inflight = null;
}
