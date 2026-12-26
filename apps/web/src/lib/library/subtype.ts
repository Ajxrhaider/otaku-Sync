// apps/web/src/lib/library/subtype.ts
//
// Readable subtypes for the library record. The `format` column stores the
// provider's own vocabulary — AniList "TV_SHORT"/"ONE_SHOT", MAL
// "light_novel", Kitsu "movie" — which reads like alphabet soup in the UI
// and hides what a wishlist entry actually is ("is this a light novel or a
// manhwa?"). This maps every known format string to a display label and,
// for plain "MANGA", refines it with the country of origin (AniList
// countryOfOrigin): JP → Manga, KR → Manhwa, CN/TW → Manhua.
//
// Pure functions only — unit-tested in subtype.test.ts.

/** Anime formats: AniList uppercase, MAL/Kitsu lowercase — keys normalized. */
const ANIME_FORMATS: Record<string, string> = {
  tv: "TV",
  tv_short: "TV short",
  short: "Short",
  movie: "Movie",
  ova: "OVA",
  ona: "ONA",
  special: "Special",
  music: "Music",
};

/** Manga formats. "MANGA" alone gets the country-specific refinement below. */
const MANGA_FORMATS: Record<string, string> = {
  manga: "Manga",
  novel: "Light novel",
  light_novel: "Light novel",
  one_shot: "One-shot",
  doujinshi: "Doujinshi",
  manhwa: "Manhwa",
  manhua: "Manhua",
};

/** Country-of-origin → the word readers actually use for the medium. */
const COUNTRY_MANGA: Record<string, string> = {
  jp: "Manga",
  kr: "Manhwa",
  cn: "Manhua",
  tw: "Manhua",
};

/**
 * Human label for one entry's subtype. `kind` may be null when only the raw
 * format is at hand (facet option lists); `country` only matters when the
 * provider said plain "manga" — AniList's MANGA covers manhwa and manhua
 * too, and only countryOfOrigin tells them apart. Unrecognized formats pass
 * through untouched so nothing regresses to a blank chip or empty facet.
 */
export function readableSubtype(
  kind: string | null,
  format: string | null,
  country: string | null,
): string | null {
  if (!format) return null;
  const key = format.trim().toLowerCase();
  if (kind !== "manga") {
    const anime = ANIME_FORMATS[key];
    if (anime) return anime;
  }
  if (kind !== "anime") {
    const manga = MANGA_FORMATS[key];
    if (manga) {
      if (key === "manga" && country) {
        const byCountry = COUNTRY_MANGA[country.trim().toLowerCase()];
        if (byCountry) return byCountry;
      }
      return manga;
    }
  }
  return format;
}
