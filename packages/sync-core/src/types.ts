// Core domain types shared by every Otaku Sync surface (web, mobile, desktop,
// extension). Single source of truth: change behaviour here — never re-declare
// these shapes inside an app. (Same pattern as Voix ERP's shared/ modules:
// code imported by every surface "so behaviour cannot drift".)

/**
 * The tracking services Otaku Sync unifies. AnimeOshi was removed 2026-12
 * (integration reverted in 0.0.25 until a team-issued client_id exists);
 * anidb/anime-planet stay in the model as documented-blocked targets so
 * clients can name them and the dispatcher answers "no adapter" honestly.
 */
export const PLATFORMS = [
  "anilist",
  "myanimelist",
  "kitsu",
  "shikimori",
  "simkl",
  "mangaupdates",
  "anidb",
  "anime-planet",
  "mangabaka",
] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Where a mutation originated — used for diagnostics and tie-break audits. */
export const SURFACES = ["web", "mobile", "desktop", "extension"] as const;
export type Surface = (typeof SURFACES)[number];

export type MediaKind = "anime" | "manga";

export const WATCH_STATUSES = [
  "planned",
  "watching",
  "completed",
  "paused",
  "dropped",
] as const;
export type WatchStatus = (typeof WATCH_STATUSES)[number];

/** The progress fields a mutation can change. All optional per mutation. */
export interface ProgressFields {
  episode?: number;
  chapter?: number;
  volume?: number;
  status?: WatchStatus;
  /**
   * Canonical 0–10 score. Adapters convert to the provider scale (MAL int
   * 0–10, AniList POINT_100 ×10, Kitsu ratingTwenty ×2, Shikimori int 0–10,
   * MangaBaka rating ×100). 0/absent means unrated.
   */
  score?: number;
}

/**
 * One offline-capable progress edit from any surface. `updatedAt` is the
 * instant the change was made on the originating device (client clock);
 * conflict resolution is timestamp-driven per field.
 */
export interface ProgressMutation {
  /** Unique offline-queue id (client-generated). */
  id: string;
  platform: Platform;
  /** The platform-local media id (what the adapter talks to). */
  externalId: string;
  kind: MediaKind;
  surface: Surface;
  /** ISO-8601 instant the change was made on the originating device. */
  updatedAt: string;
  /** The fields this mutation sets; resolution merges per field. */
  set: ProgressFields;
}

/** Result of merging every mutation for one (platform, externalId, kind). */
export interface ResolvedProgress {
  platform: Platform;
  externalId: string;
  kind: MediaKind;
  values: ProgressFields;
  /** Which mutation id supplied each field — provenance for debugging. */
  sources: Partial<Record<keyof ProgressFields, string>>;
}
