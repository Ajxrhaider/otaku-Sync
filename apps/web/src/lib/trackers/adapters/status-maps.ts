// apps/web/src/lib/trackers/adapters/status-maps.ts
//
// Pure WatchStatus ⇄ provider-status translation for every platform with a
// sync-push adapter. Single source of truth: the dispatcher, the adapters
// and the unit tests all read these tables — no provider string is ever
// written inline in an adapter again (that's how "on_hold" became "on-hold"
// in a past integration).
//
// Sources of truth for the provider values:
//   anilist      — MediaListStatus enum (GraphQL)
//   myanimelist  — MAL v2 my_list_status (anime vs manga differ!)
//   kitsu        — library-entry status (JSON:API)
//   shikimori    — v2 user_rates status
//   simkl        — watchlist "to" values (hold, not on_hold)
//   mangaupdates — numeric list ids (0 Reading … 4 On Hold; Mihon mapping)
//   mangabaka    — library state (plan_to_read, not planned)
import type { MediaKind, Platform, WatchStatus } from "@otaku-sync/sync-core";

type StatusMap = Partial<Record<WatchStatus, string>>;

const ANILIST: StatusMap = {
  planned: "PLANNING",
  watching: "CURRENT",
  completed: "COMPLETED",
  paused: "PAUSED",
  dropped: "DROPPED",
};

const MAL_ANIME: StatusMap = {
  planned: "plan_to_watch",
  watching: "watching",
  completed: "completed",
  paused: "on_hold",
  dropped: "dropped",
};

const MAL_MANGA: StatusMap = {
  planned: "want_to_read",
  watching: "reading",
  completed: "completed",
  paused: "on_hold",
  dropped: "dropped",
};

const KITSU: StatusMap = {
  planned: "planned",
  watching: "current",
  completed: "completed",
  paused: "on_hold",
  dropped: "dropped",
};

const SHIKIMORI: StatusMap = {
  planned: "planned",
  watching: "watching",
  completed: "completed",
  paused: "on_hold",
  dropped: "dropped",
};

const SIMKL: StatusMap = {
  planned: "plantowatch",
  watching: "watching",
  completed: "completed",
  paused: "hold",
  dropped: "dropped",
};

// MangaUpdates personal-list ids (Mihon's MangaUpdates.kt constants).
export const MU_LIST_IDS: StatusMap = {
  planned: "1", // Wish list
  watching: "0", // Reading
  completed: "2", // Complete
  paused: "4", // On Hold
  dropped: "3", // Unfinished
};

const MANGABAKA: StatusMap = {
  planned: "plan_to_read",
  watching: "reading",
  completed: "completed",
  paused: "paused",
  dropped: "dropped",
};

function reverse(...maps: StatusMap[]): Map<string, WatchStatus> {
  const out = new Map<string, WatchStatus>();
  for (const map of maps) {
    for (const [watch, provider] of Object.entries(map)) {
      if (provider !== undefined) out.set(provider, watch as WatchStatus);
    }
  }
  return out;
}

const REVERSE: Partial<Record<Platform, Map<string, WatchStatus>>> = {
  anilist: reverse(ANILIST),
  // Both MAL vocabularies (anime + manga) must be accepted — spreading the
  // maps would collide on identical keys and keep only one set of values.
  myanimelist: reverse(MAL_ANIME, MAL_MANGA),
  kitsu: reverse(KITSU),
  shikimori: reverse(SHIKIMORI),
  simkl: reverse(SIMKL),
  mangaupdates: reverse(MU_LIST_IDS),
  mangabaka: reverse(MANGABAKA),
};

/**
 * Provider-native status string for a platform (+ kind, which only MyAnimeList
 * treats differently). Returns undefined when the platform has no mapping —
 * callers treat that as "leave status untouched / unsupported platform".
 */
export function toProviderStatus(
  platform: Platform,
  status: WatchStatus,
  kind: MediaKind,
): string | undefined {
  if (platform === "myanimelist") {
    return (kind === "manga" ? MAL_MANGA : MAL_ANIME)[status];
  }
  const map = (
    {
      anilist: ANILIST,
      kitsu: KITSU,
      shikimori: SHIKIMORI,
      simkl: SIMKL,
      mangaupdates: MU_LIST_IDS,
      mangabaka: MANGABAKA,
    } as Partial<Record<Platform, StatusMap>>
  )[platform];
  return map?.[status];
}

/** Inverse of toProviderStatus; undefined when the provider value is unknown. */
export function fromProviderStatus(
  platform: Platform,
  providerStatus: string,
): WatchStatus | undefined {
  return REVERSE[platform]?.get(providerStatus);
}

/**
 * Status for CREATE calls when the mutation carries no explicit status:
 * progress > 0 implies the user is actively consuming it, otherwise plan.
 * (Mirrors Mihon's MU bind: hasReadChapters → Reading else Wish.)
 */
export function derivedCreateStatus(set: {
  episode?: number;
  chapter?: number;
  volume?: number;
}): WatchStatus {
  const progress = set.episode ?? set.chapter ?? set.volume ?? 0;
  return progress > 0 ? "watching" : "planned";
}
