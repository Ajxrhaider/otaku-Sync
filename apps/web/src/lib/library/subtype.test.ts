// apps/web/src/lib/library/subtype.test.ts
//
// Readable-subtype mapping: provider format vocabularies (AniList
// TV_SHORT/ONE_SHOT, MAL light_novel, Kitsu movie) → display labels, plus
// the country-of-origin refinement that turns plain "MANGA" into
// manga/manhwa/manhua.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readableSubtype } from "./subtype.ts";

test("anime formats map to readable labels across provider vocabularies", () => {
  assert.equal(readableSubtype("anime", "TV", null), "TV");
  assert.equal(readableSubtype("anime", "TV_SHORT", null), "TV short");
  assert.equal(readableSubtype("anime", "MOVIE", null), "Movie");
  assert.equal(readableSubtype("anime", "movie", null), "Movie"); // Kitsu casing
  assert.equal(readableSubtype("anime", "OVA", null), "OVA");
  assert.equal(readableSubtype("anime", "ONA", null), "ONA");
  assert.equal(readableSubtype("anime", "SPECIAL", null), "Special");
  assert.equal(readableSubtype("anime", "MUSIC", null), "Music");
});

test("manga formats: novel / one-shot / doujinshi keep their words", () => {
  assert.equal(readableSubtype("manga", "NOVEL", null), "Light novel");
  assert.equal(readableSubtype("manga", "light_novel", null), "Light novel"); // MAL
  assert.equal(readableSubtype("manga", "ONE_SHOT", null), "One-shot");
  assert.equal(readableSubtype("manga", "doujinshi", null), "Doujinshi");
});

test("plain MANGA refines by country of origin (AniList countryOfOrigin)", () => {
  assert.equal(readableSubtype("manga", "MANGA", "JP"), "Manga");
  assert.equal(readableSubtype("manga", "MANGA", "KR"), "Manhwa");
  assert.equal(readableSubtype("manga", "MANGA", "CN"), "Manhua");
  assert.equal(readableSubtype("manga", "MANGA", "TW"), "Manhua");
  assert.equal(readableSubtype("manga", "MANGA", null), "Manga");
  assert.equal(readableSubtype("manga", "MANGA", "FR"), "Manga"); // unknown origin
  assert.equal(readableSubtype("manga", "manhwa", "JP"), "Manhwa"); // format already says it
});

test("facet mode (kind null) resolves both vocabularies; unknown passes through", () => {
  assert.equal(readableSubtype(null, "TV_SHORT", null), "TV short");
  assert.equal(readableSubtype(null, "ONE_SHOT", null), "One-shot");
  assert.equal(readableSubtype(null, "MANGA", null), "Manga");
  assert.equal(readableSubtype(null, "DVD_SPECIAL", null), "DVD_SPECIAL"); // passthrough
});

test("missing format → null (UI hides the chip); whitespace tolerated", () => {
  assert.equal(readableSubtype("anime", null, null), null);
  assert.equal(readableSubtype("manga", "", null), null);
  assert.equal(readableSubtype("manga", " MANGA ", "kr"), "Manhwa");
});
