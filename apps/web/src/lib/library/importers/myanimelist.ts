// apps/web/src/lib/library/importers/myanimelist.ts
//
// Full-library import from MAL v2: users/@me/{animelist|mangalist}, 100 per
// page, offset-paged while paging.next exists. Fields: list status block +
// node metadata (titles, genres, media type, start date, totals, cover,
// updated_at — MAL's per-entry timestamp, used by the merge engine).
import type { MediaKind, Platform } from "@otaku-sync/sync-core";
import { fromProviderStatus } from "@/lib/trackers/adapters/status-maps";
import { getValidMalToken } from "@/lib/mal-refresh";
import {
  ImportError,
  firstString,
  seasonFromDate,
  type ImportedItem,
} from "./types";

const BASE = "https://api.myanimelist.net/v2";

interface MalListResponse {
  data: Array<{
    node: {
      id: number;
      title: string;
      alternative_titles?: { en?: string | null; ja?: string | null };
      main_picture?: { medium?: string; large?: string };
      genres?: Array<{ name: string }>;
      mean?: number;
      media_type?: string;
      start_date?: string | null;
      updated_at?: string | null;
      status?: string | null; // media status (airing/publishing/…)
      num_episodes?: number | null;
      num_chapters?: number | null;
      num_volumes?: number | null;
    };
    list_status: {
      status: string;
      score?: number;
      num_episodes_watched?: number;
      num_chapters_read?: number;
      num_volumes_read?: number;
      is_rewatching?: boolean;
      is_rereading?: boolean;
    };
  }>;
  paging?: { next?: string | null };
}

function fieldsFor(kind: MediaKind): string {
  const listStatus =
    kind === "anime"
      ? "list_status{status,score,num_episodes_watched,is_rewatching}"
      : "list_status{status,score,num_chapters_read,num_volumes_read,is_rereading}";
  const totals = kind === "anime" ? "num_episodes" : "num_chapters,num_volumes";
  return [
    listStatus,
    "alternative_titles",
    "main_picture",
    "genres",
    "mean",
    "media_type",
    "start_date",
    "updated_at",
    "status",
    totals,
  ].join(",");
}

/** Pure: one MAL list row → ImportedItem (unit-tested with a fixture). */
export function normalizeMalItem(
  row: MalListResponse["data"][number],
  kind: MediaKind,
): ImportedItem {
  const node = row.node;
  const ls = row.list_status;
  const status = fromProviderStatus("myanimelist", ls.status) ?? null;
  const titleEnglish = firstString(node.alternative_titles?.en);
  const titleJapanese = firstString(node.alternative_titles?.ja);

  return {
    platform: "myanimelist",
    externalId: String(node.id),
    kind,
    title: titleEnglish || node.title,
    titleRomaji: node.title,
    titleEnglish,
    titleJapanese,
    status,
    episode: kind === "anime" ? (ls.num_episodes_watched ?? null) : null,
    chapter: kind === "manga" ? (ls.num_chapters_read ?? null) : null,
    volume: kind === "manga" ? (ls.num_volumes_read ?? null) : null,
    score: typeof ls.score === "number" && ls.score > 0 ? ls.score : null,
    progressAt: node.updated_at ?? null,
    genres: (node.genres ?? []).map((g) => g.name),
    season: seasonFromDate(node.start_date),
    year: node.start_date ? Number(node.start_date.slice(0, 4)) || null : null,
    format: node.media_type ?? null,
    mediaStatus: node.status ?? null,
    totalEpisodes: node.num_episodes ?? null,
    totalChapters: node.num_chapters ?? null,
    totalVolumes: node.num_volumes ?? null,
    coverUrl: node.main_picture?.large ?? node.main_picture?.medium ?? null,
  };
}

export async function fetchLibrary(userId: string): Promise<ImportedItem[]> {
  const token = await getValidMalToken(userId);
  if (!token)
    throw new ImportError("myanimelist", "MyAnimeList is not connected");

  const out: ImportedItem[] = [];
  for (const kind of ["anime", "manga"] as const) {
    let offset = 0;
    const limit = 100;
    for (;;) {
      const url =
        `${BASE}/users/@me/${kind}list` +
        `?nsfw=true&limit=${limit}&offset=${offset}&fields=${encodeURIComponent(fieldsFor(kind))}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new ImportError(
          "myanimelist",
          `MyAnimeList responded ${res.status} during import`,
        );
      }
      const json = (await res.json()) as MalListResponse;
      for (const row of json.data) out.push(normalizeMalItem(row, kind));
      if (!json.paging?.next) break;
      offset += limit;
      if (offset > 50_000) break;
    }
  }
  return out;
}

export const platform: Platform = "myanimelist";
