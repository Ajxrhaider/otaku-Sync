import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_FILTERS,
  catPass,
  entryMatches,
  type CategoryFilters,
} from "./filter-match.ts";

const base = EMPTY_FILTERS();

function withFilter(
  key: keyof CategoryFilters,
  sel: string[],
  excl: boolean,
): CategoryFilters {
  return { ...base, [key]: { sel, excl } };
}

test("catPass: empty selection is unrestricted; include/exclude invert", () => {
  assert.equal(catPass({ sel: [], excl: false }, ["winter"]), true);
  assert.equal(catPass({ sel: [], excl: true }, ["winter"]), true);
  assert.equal(catPass({ sel: ["winter"], excl: false }, ["winter"]), true);
  assert.equal(catPass({ sel: ["winter"], excl: false }, ["spring"]), false);
  assert.equal(catPass({ sel: ["winter"], excl: true }, ["winter"]), false);
  assert.equal(catPass({ sel: ["winter"], excl: true }, ["spring"]), true);
  // null/undefined values never match an include, always pass an exclude.
  assert.equal(catPass({ sel: ["winter"], excl: false }, [null]), false);
  assert.equal(
    catPass({ sel: ["winter"], excl: true }, [null, undefined]),
    true,
  );
});

test("entryMatches: exclude TWO seasons (the user's exact ask)", () => {
  const filters = withFilter("season", ["winter", "spring"], true);
  const entry = {
    kind: "anime",
    status: "watching",
    title: "Frieren",
    genres: ["Fantasy"],
    season: "fall",
    year: 2023,
    format: "TV",
  };
  assert.equal(entryMatches(entry, filters, "", false, false), true); // fall survives
  assert.equal(
    entryMatches({ ...entry, season: "winter" }, filters, "", false, false),
    false,
  );
  assert.equal(
    entryMatches({ ...entry, season: "spring" }, filters, "", false, false),
    false,
  );
});

test("entryMatches: multi-include genre, content filter, query, conflicts", () => {
  const filters = withFilter("genre", ["Action", "Fantasy"], false);
  const entry = {
    kind: "anime",
    status: "watching",
    title: "Plaything",
    titleEnglish: "A Sense of Enjoyment",
    genres: ["Fantasy"],
    season: null,
    year: null,
    format: "ONA",
    isAdult: false,
  };
  assert.equal(entryMatches(entry, filters, "", false, false), true);
  assert.equal(
    entryMatches({ ...entry, genres: ["Comedy"] }, filters, "", false, false),
    false,
  );
  // Query matches the ALTERNATE English title (cross-source naming).
  assert.equal(
    entryMatches(entry, EMPTY_FILTERS(), "sense of enjoyment", false, false),
    true,
  );
  assert.equal(
    entryMatches(entry, EMPTY_FILTERS(), "zzz-nope", false, false),
    false,
  );
  // Conflicts-only.
  assert.equal(entryMatches(entry, EMPTY_FILTERS(), "", true, false), false);
  assert.equal(entryMatches(entry, EMPTY_FILTERS(), "", true, true), true);
  // Content: only 18+ shown.
  const adultOnly = withFilter("content", ["adult"], false);
  assert.equal(entryMatches(entry, adultOnly, "", false, false), false);
  assert.equal(
    entryMatches({ ...entry, isAdult: true }, adultOnly, "", false, false),
    true,
  );
  const sfwOnly = withFilter("content", ["sfw"], false);
  assert.equal(
    entryMatches({ ...entry, isAdult: true }, sfwOnly, "", false, false),
    false,
  );
});
