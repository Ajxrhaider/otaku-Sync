// apps/web/src/lib/library/match.ts
//
// Cross-platform identity for library entries. A title imported from MAL
// and the same title imported from AniList must land on ONE record:
//
//   1. rosetta-stone mapping id  → `mapping:<AnimeMapping|MangaMapping id>`
//      (the mappings tables already hold every platform's id for a title)
//   2. otherwise a normalized-title key → `title:<slug>` within the user's
//      kind, so a title known on only one platform still dedupes across
//      re-imports.
//
// Pure — no I/O, unit-tested.

/** NFKC, lowercase, strip punctuation/diacritics, collapse whitespace. */
export function normalizeTitle(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The unique-per-user match key for an incoming item. Mapping id when the
 * resolver found the rosetta row; normalized title otherwise.
 */
export function matchKeyFor(
  mappingId: string | null | undefined,
  title: string,
): string {
  if (mappingId) return `mapping:${mappingId}`;
  const slug = normalizeTitle(title);
  return `title:${slug}`;
}
