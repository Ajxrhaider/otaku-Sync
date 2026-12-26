// apps/web/src/lib/library/importers/anilist.ts
//
// Full-library import from AniList: Viewer name + paged MediaListCollection
// (perPage 100). AniList is the only provider that hands us the complete
// metadata set in one query — titles (romaji/english/native), genres,
// season+year, format, totals, cover, AND a per-entry updatedAt, which the
// merge engine uses as the recency signal.
import type { MediaKind, Platform } from "@otaku-sync/sync-core";
import { fromProviderStatus } from "@/lib/trackers/adapters/status-maps";
import { getAccessToken } from "@/lib/trackers";
import { ImportError, type ImportedItem } from "./types";
import { importFetch } from "./http";

const GRAPHQL = "https://graphql.anilist.co";

async function graphql<T>(
  token: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  // importFetch retries 429 (Retry-After) and 5xx — AniList's ~30
  // req/min budget tripped this run before; one blip must not kill it.
  const res = await importFetch("anilist", GRAPHQL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await res.json()) as { data?: T; errors?: unknown[] };
  if (json.errors?.length) {
    throw new ImportError(
      "anilist",
      `AniList rejected the import query: ${JSON.stringify(json.errors).slice(0, 200)}`,
    );
  }
  if (!json.data) throw new ImportError("anilist", "AniList returned no data");
  return json.data;
}

interface Viewer {
  Viewer: { id: number; name: string } | null;
}

interface MediaListItem {
  status: string;
  progress: number | null;
  progressVolumes: number | null;
  score: number | null;
  updatedAt: number | null;
  startedAt: {
    year: number | null;
    month: number | null;
    day: number | null;
  } | null;
  media: {
    id: number;
    idMal: number | null;
    type: "ANIME" | "MANGA";
    episodes: number | null;
    chapters: number | null;
    volumes: number | null;
    status: string | null;
    format: string | null;
    countryOfOrigin: string | null;
    season: string | null;
    seasonYear: number | null;
    genres: string[] | null;
    averageScore: number | null;
    isAdult?: boolean;
    title: {
      romaji: string | null;
      english: string | null;
      native: string | null;
    };
    coverImage: { large: string | null } | null;
  };
}

interface Page {
  Page: {
    pageInfo: { hasNextPage: boolean };
    mediaList: MediaListItem[];
  };
}

const PAGE_QUERY = `
query ($page: Int, $userName: String, $type: MediaType) {
  Page(page: $page, perPage: 100) {
    pageInfo { hasNextPage }
    mediaList(userName: $userName, type: $type) {
      status
      progress
      progressVolumes
      score(format: POINT_100)
      updatedAt
      startedAt { year month day }
      media {
        id
        idMal
        type
        episodes
        chapters
        volumes
        status
        format
        countryOfOrigin
        season
        seasonYear
        genres
        averageScore
        isAdult
        title { romaji english native }
        coverImage { large }
      }
    }
  }
}`;

/** Pure: one MediaList node → ImportedItem (unit-tested with a fixture). */
export function normalizeMediaListItem(item: MediaListItem): ImportedItem {
  const media = item.media;
  const kind: MediaKind = media.type === "MANGA" ? "manga" : "anime";
  const status = fromProviderStatus("anilist", item.status) ?? null;

  return {
    platform: "anilist",
    externalId: String(media.id),
    kind,
    title: media.title?.english || media.title?.romaji || String(media.id),
    titleRomaji: media.title?.romaji ?? null,
    titleEnglish: media.title?.english ?? null,
    titleJapanese: media.title?.native ?? null,
    status,
    episode: kind === "anime" ? (item.progress ?? null) : null,
    chapter: kind === "manga" ? (item.progress ?? null) : null,
    volume: kind === "manga" ? (item.progressVolumes ?? null) : null,
    score: item.score != null ? item.score / 10 : null,
    isAdult: media.isAdult ?? false,
    progressAt: item.updatedAt
      ? new Date(item.updatedAt * 1000).toISOString()
      : null,
    genres: media.genres ?? [],
    season: media.season ? media.season.toLowerCase() : null,
    year: media.seasonYear ?? item.startedAt?.year ?? null,
    format: media.format ?? null,
    country: media.countryOfOrigin ?? null,
    mediaStatus: media.status ?? null,
    totalEpisodes: media.episodes,
    totalChapters: media.chapters,
    totalVolumes: media.volumes,
    coverUrl: media.coverImage?.large ?? null,
    altIds: media.idMal != null ? { myanimelist: String(media.idMal) } : {},
  };
}

export async function fetchLibrary(userId: string): Promise<ImportedItem[]> {
  const token = await getAccessToken(userId, "anilist");
  if (!token) {
    throw new ImportError("anilist", "AniList is not connected");
  }

  const viewer = await graphql<Viewer>(
    token,
    `
      query {
        Viewer {
          id
          name
        }
      }
    `,
    {},
  );
  const userName = viewer.Viewer?.name;
  if (!userName) {
    throw new ImportError("anilist", "AniList session is no longer valid");
  }

  const out: ImportedItem[] = [];
  for (const type of ["ANIME", "MANGA"] as const) {
    let page = 1;
    for (;;) {
      const data = await graphql<Page>(token, PAGE_QUERY, {
        page,
        userName,
        type,
      });
      for (const item of data.Page.mediaList) {
        out.push(normalizeMediaListItem(item));
      }
      if (!data.Page.pageInfo.hasNextPage) break;
      page += 1;
      if (page > 500) break; // sanity: 50k items — never loop forever
    }
  }
  return out;
}

export const platform: Platform = "anilist";
