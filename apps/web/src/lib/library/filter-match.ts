// apps/web/src/lib/library/filter-match.ts
//
// Pure matching core for the library toolbar: every categorical filter
// is MULTI-select with a per-filter mode — include ONLY the selected
// values, or exclude them ("everything except winter and spring").
// `sel: []` = no restriction. Kept out of the component so the include/
// exclude rules are unit-testable.

export interface CatFilter {
  /** Selected values ([] = unrestricted). */
  sel: string[];
  /** true = "everything EXCEPT these values". */
  excl: boolean;
}

export type CategoryKey =
  "kind" | "status" | "genre" | "season" | "year" | "format" | "content";

export type CategoryFilters = Record<CategoryKey, CatFilter>;

export function emptyCat(): CatFilter {
  return { sel: [], excl: false };
}

export function EMPTY_FILTERS(): CategoryFilters {
  return {
    kind: emptyCat(),
    status: emptyCat(),
    genre: emptyCat(),
    season: emptyCat(),
    year: emptyCat(),
    format: emptyCat(),
    content: emptyCat(),
  };
}

/**
 * Does this entry pass one category? `values` is what the entry carries
 * for the category (genre is a list; everything else is single-valued).
 */
export function catPass(
  f: CatFilter,
  values: Array<string | null | undefined>,
): boolean {
  if (f.sel.length === 0) return true; // no restriction
  const has = values.some(
    (v) => v !== null && v !== undefined && f.sel.includes(v),
  );
  return f.excl ? !has : has;
}

export interface FilterableEntry {
  kind: string;
  status: string | null;
  title: string;
  titleEnglish?: string | null;
  titleRomaji?: string | null;
  titleJapanese?: string | null;
  genres: string[];
  season: string | null;
  year: number | null;
  format: string | null;
  isAdult?: boolean;
}

/** Full toolbar predicate: categories + free-text query + conflicts-only. */
export function entryMatches(
  e: FilterableEntry,
  filters: CategoryFilters,
  query: string,
  conflictsOnly: boolean,
  needsDecision: boolean,
): boolean {
  if (!catPass(filters.kind, [e.kind])) return false;
  if (!catPass(filters.status, [e.status])) return false;
  if (!catPass(filters.genre, e.genres)) return false;
  if (!catPass(filters.season, [e.season])) return false;
  if (!catPass(filters.year, [e.year !== null ? String(e.year) : null])) {
    return false;
  }
  if (!catPass(filters.format, [e.format])) return false;
  // Content: "sfw" = everything not flagged adult, "adult" = flagged.
  if (!catPass(filters.content, [e.isAdult ? "adult" : "sfw"])) return false;

  if (conflictsOnly && !needsDecision) return false;

  const q = query.trim().toLowerCase();
  if (q) {
    const hay = [e.title, e.titleEnglish, e.titleRomaji, e.titleJapanese]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}
