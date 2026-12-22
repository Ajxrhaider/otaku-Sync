// apps/web/src/lib/library/importers/kitsu.ts
//
// Full-library import from Kitsu: JSON:API library-entries paged 50 at a
// time with the medium + its genres included. Rating is 0-10 already;
// progressed_at is the per-entry timestamp the merge engine needs.
import type { MediaKind, Platform } from "@otaku-sync/sync-core";
import { fromProviderStatus } from "@/lib/trackers/adapters/status-maps";
import { getValidKitsuToken } from "@/lib/trackers/adapters/kitsu-credentials";
import { ImportError, seasonFromDate, type ImportedItem } from "./types";

const API = "https://kitsu.io/api/edge";

interface LibraryEntryAttrs {
  status: string;
  progress: number | null;
  rating: number | null;
  progressed_at: string | null;
}

interface IncludedMedia {
  type: "anime" | "manga";
  id: string;
  attributes: {
    titles?: {
      en?: string | null;
      en_ja?: string | null;
      ja?: string | null;
      ru?: string | null;
    };
    canonicalTitle?: string | null;
    episodeCount?: number | null;
    chapterCount?: number | null;
    volumeCount?: number | null;
    status?: string | null;
    subtype?: string | null;
    startDate?: string | null;
    posterImage?: { original?: string | null; large?: string | null } | null;
  };
}

interface IncludedGenre {
  type: "genres";
  id: string;
  attributes: { name?: string | null };
}

interface KitsuPage {
  data: Array<{
    id: string;
    type: "library-entries";
    attributes: LibraryEntryAttrs;
    relationships?: {
      anime?: { data?: { id: string } | null };
      manga?: { data?: { id: string } | null };
    };
  }>;
  included?: Array<IncludedMedia | IncludedGenre>;
}

/** Pure: one Kitsu page → ImportedItems (unit-tested with a fixture). */
export function normalizeKitsuPage(page: KitsuPage): ImportedItem[] {
  const mediaById = new Map<
    string,
    { media: IncludedMedia; genres: string[] }
  >();
  // Genre names live in top-level `included` entries; Kitsu links them to
  // each medium through the medium's `relationships.genres.data` ids (the
  // include chain `anime,anime.genres` supplies both sides).
  const genreNames: string[] = [];
  for (const inc of page.included ?? []) {
    if (inc.type === "genres" && inc.attributes.name) {
      genreNames.push(inc.attributes.name);
    }
  }

  for (const inc of page.included ?? []) {
    if (inc.type === "anime" || inc.type === "manga") {
      mediaById.set(inc.id, { media: inc, genres: [] });
    }
  }
  // Attach genres: Kitsu's `include=anime.genres` nests genre ids under the
  // medium's relationships — re-walk raw included for relationship links.
  for (const inc of page.included ?? []) {
    if (inc.type !== "anime" && inc.type !== "manga") continue;
    const rel = (
      inc as unknown as {
        relationships?: { genres?: { data?: Array<{ id: string }> } };
      }
    ).relationships?.genres?.data;
    if (!rel) continue;
    const target = mediaById.get(inc.id);
    if (!target) continue;
    for (const g of page.included ?? []) {
      if (g.type === "genres" && rel.some((r) => r.id === g.id)) {
        if (g.attributes.name) target.genres.push(g.attributes.name);
      }
    }
  }

  const out: ImportedItem[] = [];
  for (const entry of page.data) {
    const attrs = entry.attributes;
    const isMangaRel = entry.relationships?.manga?.data;
    const mediaId = isMangaRel
      ? isMangaRel.id
      : (entry.relationships?.anime?.data?.id ?? "");
    const hit = mediaById.get(mediaId);
    if (!hit) continue;
    const kind: MediaKind = hit.media.type === "manga" ? "manga" : "anime";
    const a = hit.media.attributes;
    const titles = a.titles ?? {};
    const title =
      a.canonicalTitle || titles.en || titles.en_ja || titles.ja || mediaId;
    const status = fromProviderStatus("kitsu", attrs.status) ?? null;
    // Per-media genres when the relationship linked them; else the page's
    // genre set (pages are per-kind, so this stays accurate enough).
    const genres = hit.genres.length ? hit.genres : genreNames;

    out.push({
      platform: "kitsu",
      externalId: hit.media.id,
      kind,
      title,
      titleRomaji: titles.en_ja || titles.ja || null,
      titleEnglish: titles.en || null,
      titleJapanese: titles.ja || null,
      status,
      episode: kind === "anime" ? (attrs.progress ?? null) : null,
      chapter: kind === "manga" ? (attrs.progress ?? null) : null,
      volume: null, // Kitsu tracks volume progress only on some entries
      score: (() => {
        const r = Number(attrs.rating);
        return Number.isFinite(r) && r > 0 ? r : null;
      })(),
      progressAt: attrs.progressed_at ?? null,
      genres,
      season: seasonFromDate(a.startDate),
      year: a.startDate ? Number(a.startDate.slice(0, 4)) || null : null,
      format: a.subtype ?? null,
      mediaStatus: a.status ?? null,
      totalEpisodes: a.episodeCount ?? null,
      totalChapters: a.chapterCount ?? null,
      totalVolumes: a.volumeCount ?? null,
      coverUrl: a.posterImage?.original || a.posterImage?.large || null,
    });
  }
  return out;
}

export async function fetchLibrary(userId: string): Promise<ImportedItem[]> {
  const token = await getValidKitsuToken(userId);
  if (!token) throw new ImportError("kitsu", "Kitsu is not connected");

  // Whose list? The authenticated user's own id.
  const meRes = await fetch(`${API}/users?filter[self]=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!meRes.ok) {
    throw new ImportError(
      "kitsu",
      `Kitsu responded ${meRes.status} during import`,
    );
  }
  const me = (await meRes.json()) as { data?: Array<{ id: string }> };
  const userIdKitsu = me.data?.[0]?.id;
  if (!userIdKitsu) {
    throw new ImportError("kitsu", "Kitsu session is no longer valid");
  }

  const out: ImportedItem[] = [];
  for (const kind of ["anime", "manga"] as const) {
    let offset = 0;
    for (;;) {
      const url =
        `${API}/library-entries?filter[user_id]=${userIdKitsu}` +
        `&filter[kind]=${kind}&page[offset]=${offset}&page[limit]=50` +
        `&include=${kind},${kind}.genres` +
        `&fields[library-entry]=status,progress,rating,progressed_at` +
        `&fields[${kind}]=titles,canonicalTitle,episodeCount,chapterCount,volumeCount,status,subtype,startDate,posterImage`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new ImportError(
          "kitsu",
          `Kitsu responded ${res.status} during import`,
        );
      }
      const page = (await res.json()) as KitsuPage;
      const items = normalizeKitsuPage(page);
      out.push(...items);
      if (page.data.length < 50) break;
      offset += 50;
      if (offset > 50_000) break;
    }
  }
  return out;
}

export const platform: Platform = "kitsu";
