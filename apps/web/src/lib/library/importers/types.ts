// apps/web/src/lib/library/importers/types.ts
//
// The normalized shape every provider importer emits. One ImportedItem =
// one platform's say about one title; the ingest pipeline matches it to a
// LibraryEntry (rosetta mapping → normalized title), stores it as that
// platform's snapshot, and merges it into the canonical record.
import type { MediaKind, Platform, WatchStatus } from "@otaku-sync/sync-core";

export interface ImportedItem {
  platform: Platform;
  /** Provider-native id for THIS platform (string; MU uses base36 codes). */
  externalId: string;
  kind: MediaKind;

  // Titles — all three when the provider has them (display order: English,
  // romaji, native Japanese; `title` is the best single display line).
  title: string;
  titleRomaji?: string | null;
  titleEnglish?: string | null;
  titleJapanese?: string | null;

  // Progress snapshot
  status?: WatchStatus | null;
  episode?: number | null;
  chapter?: number | null;
  volume?: number | null;
  /** 0-10, same scale as the rest of the app. */
  score?: number | null;
  /** Provider's per-item updated_at (null when it has none — e.g. old MAL). */
  progressAt?: string | null;
  /** Adult/NSFW title (AniList isAdult, MAL nsfw); default false. */
  isAdult?: boolean;

  // Metadata for the library's grouping/filtering/sorting
  genres?: string[];
  season?: string | null; // winter|spring|summer|fall
  year?: number | null;
  format?: string | null; // TV|movie|OVA|manga|manhwa|...
  country?: string | null; // ISO origin (AniList countryOfOrigin) — refines manga→manhwa/manhua
  mediaStatus?: string | null; // airing|publishing|finished|...
  totalEpisodes?: number | null;
  totalChapters?: number | null;
  totalVolumes?: number | null;
  coverUrl?: string | null;

  /**
   * Cross-ids the provider handed us for free (AniList's idMal, Simkl's
   * mal id, MangaBaka's source ids). Used to match the same title across
   * platforms even when the rosetta mapping table has no row yet.
   */
  altIds?: Record<string, string>;
}

/** Per-platform import outcome for the route summary. */
export interface ImportOutcome {
  platform: Platform;
  fetched: number;
  ingested: number;
  conflicts: number;
  error?: string; // safe-to-echo (never a provider body)
}

/** Thrown by importers for auth/network failures; message is operator-safe. */
export class ImportError extends Error {
  constructor(
    readonly platform: Platform,
    message: string,
  ) {
    super(message);
    this.name = "ImportError";
  }
}

/** Map a start date (YYYY-MM-DD-ish) to the northern-hemisphere season. */
export function seasonFromDate(date: string | null | undefined): string | null {
  if (!date) return null;
  const month = Number(date.slice(5, 7));
  if (!Number.isFinite(month) || month < 1 || month > 12) return null;
  if (month <= 3) return "winter";
  if (month <= 6) return "spring";
  if (month <= 9) return "summer";
  return "fall";
}

/** First non-empty string wins — used to fold titles across providers. */
export function firstString(...values: Array<string | null | undefined>) {
  for (const v of values) {
    if (v && v.trim()) return v.trim();
  }
  return null;
}
