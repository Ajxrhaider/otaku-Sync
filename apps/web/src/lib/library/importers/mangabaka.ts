// apps/web/src/lib/library/importers/mangabaka.ts
//
// Full-library import from MangaBaka: GET /v1/my/library paged (50/page,
// `pagination.next` gates the loop — all states in one pass when `state`
// is omitted). Rich metadata: native + romanized titles, year, type,
// genres_v2, totals, cover. Note the 0-100 rating scale (÷10 → our 0-10).
import type { Platform } from "@otaku-sync/sync-core";
import { fromProviderStatus } from "@/lib/trackers/adapters/status-maps";
import { getValidMangabakaToken } from "@/lib/mangabaka-refresh";
import { MANGABAKA_API_BASE, mangabakaHeaders } from "@/lib/mangabaka";
import { ImportError, type ImportedItem } from "./types";

interface BakaSeries {
  id: number;
  title: string;
  native_title?: string | null;
  romanized_title?: string | null;
  year?: number | null;
  status?: string | null; // releasing|completed|cancelled|hiatus|...
  type?: string | null; // manga|manhwa|manhua|novel|...
  total_chapters?: string | number | null;
  final_volume?: string | number | null;
  cover?: { raw?: { url?: string | null } | null } | null;
  genres_v2?: Array<{ name?: string; title?: string; genre?: string }> | null;
  source?: {
    my_anime_list?: { id?: number | null } | null;
    anilist?: { id?: number | null } | null;
  } | null;
}

interface BakaLibraryEntry {
  id: number;
  series_id: number;
  state?: string | null;
  rating?: number | null; // 0-100
  progress_chapter?: number | null;
  progress_volume?: number | null;
  start_date?: string | null;
  finish_date?: string | null;
  updated_at?: string | null;
  Series: BakaSeries;
}

interface LibraryResponse {
  status?: number;
  pagination?: { count?: number; next?: string | null; page?: number };
  data: BakaLibraryEntry[];
}

function int(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

function genreNames(series: BakaSeries): string[] {
  const out: string[] = [];
  for (const g of series.genres_v2 ?? []) {
    const name = g.name ?? g.title ?? g.genre;
    if (name) out.push(name);
  }
  return out;
}

/** Pure: one MangaBaka library row → ImportedItem (unit-tested). */
export function normalizeBakaItem(entry: BakaLibraryEntry): ImportedItem {
  const series = entry.Series;
  const status = entry.state
    ? (fromProviderStatus("mangabaka", entry.state) ?? null)
    : null;

  return {
    platform: "mangabaka",
    externalId: String(entry.series_id),
    kind: "manga",
    title: series.title,
    titleRomaji: series.romanized_title || series.title,
    titleEnglish: null,
    titleJapanese: series.native_title ?? null,
    status,
    episode: null,
    chapter: int(entry.progress_chapter),
    volume: int(entry.progress_volume),
    // MangaBaka ratings are 0-100 (MALSync divides by 10 for the 0-10 scale)
    score:
      typeof entry.rating === "number" && entry.rating > 0
        ? entry.rating / 10
        : null,
    progressAt: entry.updated_at ?? null,
    genres: genreNames(series),
    season: null,
    year: series.year ?? null,
    format: series.type ?? null,
    mediaStatus: series.status ?? null,
    totalChapters: int(series.total_chapters),
    totalVolumes: int(series.final_volume),
    coverUrl: series.cover?.raw?.url ?? null,
    altIds: bakaAltIds(series),
  };
}

/** MangaBaka hands us the MAL/AniList ids it knows for the series. */
function bakaAltIds(series: BakaSeries): Record<string, string> {
  const out: Record<string, string> = {};
  const mal = series.source?.my_anime_list?.id;
  const anilist = series.source?.anilist?.id;
  if (mal != null) out.myanimelist = String(mal);
  if (anilist != null) out.anilist = String(anilist);
  return out;
}

export async function fetchLibrary(userId: string): Promise<ImportedItem[]> {
  const token = await getValidMangabakaToken(userId);
  if (!token) throw new ImportError("mangabaka", "MangaBaka is not connected");

  const out: ImportedItem[] = [];
  let page = 1;
  for (;;) {
    const res = await fetch(
      `${MANGABAKA_API_BASE}/v1/my/library?page=${page}&limit=50`,
      { headers: mangabakaHeaders(token) },
    );
    if (!res.ok) {
      throw new ImportError(
        "mangabaka",
        `MangaBaka responded ${res.status} during import`,
      );
    }
    const json = (await res.json()) as LibraryResponse;
    for (const entry of json.data ?? []) out.push(normalizeBakaItem(entry));
    if (!json.pagination?.next) break;
    page += 1;
    if (page > 1000) break;
  }
  return out;
}

export const platform: Platform = "mangabaka";
