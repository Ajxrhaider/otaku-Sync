// apps/web/src/lib/catalog/anilist.ts
//
// Public catalog search — the "find something new to watch" half of a
// full tracking service. AniList's GraphQL endpoint serves search
// WITHOUT a token (unlike list reads, which need the viewer's OAuth);
// one query returns the whole metadata set the library already stores
// (titles in three forms, genres, season+year, format, totals, cover),
// mapped to the exact conventions the AniList IMPORTER uses so a
// catalog Add and an AniList import produce identical records.
//
// Responses are cached in-process for 60s: search-as-you-type would
// otherwise burn AniList's ~30 req/min budget in seconds, and identical
// queries (re-focus, double-submit) should be free.

import type { MediaKind } from "@otaku-sync/sync-core";

const GRAPHQL = "https://graphql.anilist.co";
const PER_PAGE = 24;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 100;

/** One search result, shaped for the Discover grid + the Add route. */
export interface CatalogItem {
  /** AniList media id (numeric string) — the Add route's externalId. */
  externalId: string;
  /** Cross-reference for users who also track on MAL. */
  idMal: number | null;
  kind: MediaKind;
  /** Best single display line: English → romaji → id (importer rule). */
  title: string;
  titleRomaji: string | null;
  titleEnglish: string | null;
  titleJapanese: string | null;
  format: string | null;
  /** Provider word: RELEASING / FINISHED / … (same as the importer). */
  mediaStatus: string | null;
  episodes: number | null;
  chapters: number | null;
  year: number | null;
  /** Community average, 0-100 (AniList scale) — display divides by 10. */
  averageScore: number | null;
  genres: string[];
  coverUrl: string | null;
  /** Plain text, single-spaced, ≤280 chars (AniList ships HTML). */
  description: string | null;
}

/** AniList Media shape for the fields we consume (search query). */
interface AniListMedia {
  id: number;
  idMal?: number | null;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  chapters?: number | null;
  averageScore?: number | null;
  startDate?: { year?: number | null } | null;
  season?: string | null;
  seasonYear?: number | null;
  genres?: string[] | null;
  description?: string | null;
  coverImage?: { large?: string | null } | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
}

/** HTML → plain text: tags dropped, entities left readable, one space. */
export function stripDescription(
  html: string | null | undefined,
): string | null {
  if (!html) return null;
  const plain = html
    .replace(/<br\s*\/?>/gi, "\n") // explicit line break → space
    .replace(/<[^>]+>/g, "") // other tags vanish — no stray space
    .replace(/\s+/g, " ") // …but never join words across a break
    .trim();
  if (!plain) return null;
  return plain.length > 280 ? `${plain.slice(0, 279)}…` : plain;
}

/**
 * Map one AniList Media onto a CatalogItem. Conventions copied from
 * the AniList importer (lib/library/importers/anilist.ts) — title
 * fallback, lowercase season, raw format/mediaStatus — so a title
 * added from Discover matches the same title imported later from the
 * user's AniList list (one record, no drift).
 * Returns null for unusable rows (no id or no title at all).
 */
export function mapMedia(m: AniListMedia, kind: MediaKind): CatalogItem | null {
  const romaji = m.title?.romaji ?? null;
  const english = m.title?.english ?? null;
  const japanese = m.title?.native ?? null;
  const title = english || romaji || (m.id != null ? String(m.id) : null);
  if (title == null || title === "") return null;

  return {
    externalId: String(m.id),
    idMal: m.idMal ?? null,
    kind,
    title,
    titleRomaji: romaji,
    titleEnglish: english,
    titleJapanese: japanese,
    format: m.format ?? null,
    mediaStatus: m.status ?? null,
    episodes: m.episodes ?? null,
    chapters: m.chapters ?? null,
    year: m.seasonYear ?? m.startDate?.year ?? null,
    averageScore: m.averageScore ?? null,
    genres: (m.genres ?? []).filter(Boolean),
    coverUrl: m.coverImage?.large ?? null,
    description: stripDescription(m.description),
  };
}

export class CatalogSearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogSearchError";
  }
}

// ── 60s response cache (query+kind → items) ───────────────────────────
const cache = new Map<string, { at: number; items: CatalogItem[] }>();

function cacheGet(key: string): CatalogItem[] | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.items;
}

function cacheSet(key: string, items: CatalogItem[]): void {
  if (cache.size >= CACHE_MAX) {
    // Map preserves insertion order — evict the oldest entry.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), items });
}

const SEARCH_QUERY = /* GraphQL */ `
  query ($search: String!, $type: MediaType!, $perPage: Int!) {
    Page(page: 1, perPage: $perPage) {
      media(search: $search, type: $type) {
        id
        idMal
        format
        status
        episodes
        chapters
        averageScore
        startDate {
          year
        }
        season
        seasonYear
        genres
        description(asHtml: false)
        coverImage {
          large
        }
        title {
          romaji
          english
          native
        }
      }
    }
  }
`;

/**
 * Search the public AniList catalog. Throws CatalogSearchError with a
 * human message on network/HTTP/GraphQL failure — the route turns it
 * into a 502 the UI can show without a stack trace.
 */
export async function searchCatalog(
  query: string,
  kind: MediaKind,
): Promise<CatalogItem[]> {
  const q = query.trim();
  if (!q) return [];

  const key = `${kind}:${q.toLowerCase()}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  let res: Response;
  try {
    res = await fetch(GRAPHQL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: SEARCH_QUERY,
        variables: {
          search: q,
          type: kind === "manga" ? "MANGA" : "ANIME",
          perPage: PER_PAGE,
        },
      }),
      signal: AbortSignal.timeout(8_000),
      // Search results are shared, not personal — let the edge cache help.
      cache: "no-store",
    });
  } catch {
    throw new CatalogSearchError(
      "Could not reach AniList — check your connection and retry.",
    );
  }

  if (res.status === 429) {
    throw new CatalogSearchError(
      "AniList is rate-limiting searches — wait a moment and retry.",
    );
  }
  if (!res.ok) {
    throw new CatalogSearchError(
      `AniList responded ${res.status} — try again shortly.`,
    );
  }

  let payload: {
    data?: {
      Page?: {
        media?: (AniListMedia | null)[] | null;
      } | null;
    } | null;
    errors?: { message?: string }[];
  };
  try {
    payload = (await res.json()) as typeof payload;
  } catch {
    throw new CatalogSearchError("AniList returned an unreadable response.");
  }
  if (payload.errors?.length) {
    throw new CatalogSearchError(
      payload.errors[0]?.message ?? "AniList query failed.",
    );
  }

  const media = payload.data?.Page?.media ?? [];
  const items: CatalogItem[] = [];
  for (const m of media) {
    if (!m) continue;
    const item = mapMedia(m, kind);
    if (item) items.push(item);
  }
  cacheSet(key, items);
  return items;
}
