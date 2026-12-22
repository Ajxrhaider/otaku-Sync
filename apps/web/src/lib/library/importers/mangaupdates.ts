// apps/web/src/lib/library/importers/mangaupdates.ts
//
// Full-library import from MangaUpdates (official API v1):
//   GET  /lists                → the user's lists (defaults: ids 0–4)
//   POST /lists/{id}/search    → paged items in one list ({page, perpage})
// Each result item carries the series + the read progress for THAT list;
// list id → WatchStatus via the shared MU_LIST_IDS table (custom lists →
// no status, progress still recorded). Paced ~4 req/s per the AUP.
import type { Platform } from "@otaku-sync/sync-core";
import { fromProviderStatus } from "@/lib/trackers/adapters/status-maps";
import { getAccessToken } from "@/lib/trackers";
import {
  MANGAUPDATES_API_BASE,
  MANGAUPDATES_USER_AGENT,
} from "@/lib/mangaupdates";
import { ImportError, type ImportedItem } from "./types";

interface MuList {
  id: number | string;
  name?: string;
}

interface MuSearchResult {
  series?: {
    id: string; // base36 code, e.g. "aqw5kar"
    title?: string;
    associated?: Array<{ title?: string }> | null;
    genres?: Array<{ genre?: string }> | null;
    year?: string | number | null;
    image?: { url?: string | null } | null;
  };
  list_id?: number | string | null;
  status?: {
    chapter?: number | string | null;
    volume?: number | string | null;
  } | null;
  date_added?: string | null;
  last_updated?: string | null;
}

interface MuSearchResponse {
  total_hits?: number;
  page?: number;
  results?: MuSearchResult[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "User-Agent": MANGAUPDATES_USER_AGENT,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

function num(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

/** Pure: one MU list item → ImportedItem (unit-tested with a fixture). */
export function normalizeMuItem(
  item: MuSearchResult,
  listId: number | string,
): ImportedItem | null {
  const id = item.series?.id;
  if (!id) return null;
  const status = fromProviderStatus("mangaupdates", String(listId)) ?? null;
  const title = item.series?.title ?? `#${id}`;

  return {
    platform: "mangaupdates",
    externalId: id,
    kind: "manga",
    title,
    titleRomaji: item.series?.title ?? null,
    status,
    episode: null,
    chapter: num(item.status?.chapter),
    volume: num(item.status?.volume),
    score: null, // MU scores live on the series, not the list item
    progressAt: item.last_updated ?? item.date_added ?? null,
    genres: (item.series?.genres ?? [])
      .map((g) => g?.genre)
      .filter((g): g is string => Boolean(g)),
    season: null,
    year: item.series?.year ? Number(item.series.year) || null : null,
    format: null,
    mediaStatus: null,
    totalChapters: null,
    coverUrl: item.series?.image?.url ?? null,
  };
}

export async function fetchLibrary(userId: string): Promise<ImportedItem[]> {
  const token = await getAccessToken(userId, "mangaupdates");
  if (!token) {
    throw new ImportError("mangaupdates", "MangaUpdates is not connected");
  }

  const listsRes = await fetch(`${MANGAUPDATES_API_BASE}/lists`, {
    headers: headers(token),
  });
  if (!listsRes.ok) {
    throw new ImportError(
      "mangaupdates",
      `MangaUpdates responded ${listsRes.status} during import`,
    );
  }
  const lists = (await listsRes.json()) as MuList[] | { lists?: MuList[] };
  const rows = Array.isArray(lists) ? lists : (lists.lists ?? []);

  const out: ImportedItem[] = [];
  for (const list of rows) {
    let page = 1;
    for (;;) {
      const res = await fetch(
        `${MANGAUPDATES_API_BASE}/lists/${list.id}/search`,
        {
          method: "POST",
          headers: headers(token),
          body: JSON.stringify({ search: "", page, perpage: 100 }),
        },
      );
      if (!res.ok) {
        throw new ImportError(
          "mangaupdates",
          `MangaUpdates responded ${res.status} during list import`,
        );
      }
      const json = (await res.json()) as MuSearchResponse;
      const results = json.results ?? [];
      for (const item of results) {
        const normalized = normalizeMuItem(item, list.id);
        if (normalized) out.push(normalized);
      }
      if (results.length < 100) break;
      page += 1;
      if (page > 500) break;
      await sleep(250); // stay well under the published rate limits
    }
  }
  return out;
}

export const platform: Platform = "mangaupdates";
