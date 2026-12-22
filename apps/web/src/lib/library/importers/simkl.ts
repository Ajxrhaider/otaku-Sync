// apps/web/src/lib/library/importers/simkl.ts
//
// Full-library import from Simkl: one GET /sync/all-items/anime returns the
// entire anime history ({anime:[{show, status, last_watched, …}]} — the
// shape MALSync's helper.syncList consumes). Simkl does NOT track manga —
// the importer returns anime only, by design.
import type { Platform } from "@otaku-sync/sync-core";
import { fromProviderStatus } from "@/lib/trackers/adapters/status-maps";
import { getValidSimklToken } from "@/lib/simkl-refresh";
import { SIMKL_API_BASE, SIMKL_USER_AGENT } from "@/lib/simkl";
import { ImportError, type ImportedItem } from "./types";

interface SimklShow {
  ids: {
    simkl?: number | string;
    mal?: number | null;
    anidb?: number | null;
    slug?: string | null;
  };
  title?: string;
  year?: number | null;
  poster?: string | null;
  total_episodes?: number | null;
}

interface SimklItem {
  show: SimklShow;
  status?: string; // plantowatch|watching|completed|hold|dropped
  last_watched?: number | null; // episode number
  total_episodes_count?: number | null;
  user_rating?: number | null; // 1-10
  last_watched_at?: string | null;
}

interface AllItemsResponse {
  anime?: SimklItem[];
}

/** Pure: one Simkl item → ImportedItem (unit-tested with a fixture). */
export function normalizeSimklItem(item: SimklItem): ImportedItem {
  const externalId = String(item.show.ids.simkl ?? item.show.ids.mal ?? "");
  const status = item.status
    ? (fromProviderStatus("simkl", item.status) ?? null)
    : null;
  const completed = status === "completed";

  return {
    platform: "simkl",
    externalId,
    kind: "anime",
    title: item.show.title || `#${externalId}`,
    titleEnglish: item.show.title ?? null,
    status,
    // Simkl's last_watched is the watched count; completed jumps to total.
    episode: completed
      ? (item.total_episodes_count ?? item.last_watched ?? null)
      : (item.last_watched ?? null),
    score:
      typeof item.user_rating === "number" && item.user_rating > 0
        ? item.user_rating
        : null,
    progressAt: item.last_watched_at ?? null,
    genres: [],
    season: null,
    year: item.show.year ?? null,
    format: null,
    mediaStatus: null,
    totalEpisodes:
      item.total_episodes_count ?? item.show.total_episodes ?? null,
    coverUrl: item.show.poster
      ? `https://simkl.in/posters/${item.show.poster}_ca.jpg`
      : null,
    altIds:
      item.show.ids.mal != null
        ? { myanimelist: String(item.show.ids.mal) }
        : {},
  };
}

export async function fetchLibrary(userId: string): Promise<ImportedItem[]> {
  const token = await getValidSimklToken(userId);
  if (!token) throw new ImportError("simkl", "Simkl is not connected");

  const res = await fetch(`${SIMKL_API_BASE}/sync/all-items/anime`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": SIMKL_USER_AGENT,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    throw new ImportError(
      "simkl",
      `Simkl responded ${res.status} during import`,
    );
  }
  const json = (await res.json()) as AllItemsResponse;
  return (json.anime ?? []).map(normalizeSimklItem);
}

export const platform: Platform = "simkl";
