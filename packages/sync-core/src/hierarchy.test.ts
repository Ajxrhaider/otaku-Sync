// packages/sync-core/src/hierarchy.test.ts
//
// Authority hierarchy: shipped defaults (MAL first for BOTH kinds, per the
// product owner), user/entry overrides, normalization (unknown platforms
// dropped, missing defaults appended), and the more-correct comparison
// including the unranked-vs-unranked tie that escalates to the user.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HIERARCHIES,
  authorityIndex,
  moreCorrect,
  resolveHierarchy,
} from "./hierarchy.ts";

test("shipped defaults are MAL-first for anime and manga", () => {
  assert.equal(DEFAULT_HIERARCHIES.anime[0], "myanimelist");
  assert.equal(DEFAULT_HIERARCHIES.manga[0], "myanimelist");
  // every default entry is a known platform
  const known = new Set([
    "anilist",
    "myanimelist",
    "kitsu",
    "shikimori",
    "simkl",
    "mangaupdates",
    "anidb",
    "anime-planet",
    "mangabaka",
  ]);
  for (const p of [
    ...DEFAULT_HIERARCHIES.anime,
    ...DEFAULT_HIERARCHIES.manga,
  ]) {
    assert.ok(known.has(p), `unknown platform in default: ${p}`);
  }
});

test("no preference → defaults", () => {
  assert.deepEqual(resolveHierarchy("anime"), [...DEFAULT_HIERARCHIES.anime]);
  assert.deepEqual(resolveHierarchy("manga", null, null), [
    ...DEFAULT_HIERARCHIES.manga,
  ]);
});

test("user preference reorders and keeps omitted defaults at the end", () => {
  const h = resolveHierarchy("anime", ["anilist", "simkl"]);
  assert.deepEqual(h.slice(0, 2), ["anilist", "simkl"]);
  // omitted defaults appended in default order, no duplicates
  assert.equal(h.length, DEFAULT_HIERARCHIES.anime.length);
  assert.equal(new Set(h).size, h.length);
  for (const p of DEFAULT_HIERARCHIES.anime) assert.ok(h.includes(p));
});

test("unknown platforms in a preference are dropped; all-unknown falls back", () => {
  const h = resolveHierarchy("manga", ["not-a-platform", "also-bogus"]);
  assert.deepEqual(h, [...DEFAULT_HIERARCHIES.manga]);
});

test("entry preference beats user preference", () => {
  const h = resolveHierarchy(
    "anime",
    ["myanimelist", "anilist"],
    ["kitsu", "anilist"],
  );
  assert.equal(h[0], "kitsu");
  assert.equal(h[1], "anilist");
  // user's top pick still present, just demoted
  assert.ok(h.includes("myanimelist"));
});

test("authorityIndex: 0 is most correct, absent platforms rank last", () => {
  const h = resolveHierarchy("anime");
  assert.equal(authorityIndex(h, "myanimelist"), 0);
  assert.equal(authorityIndex(h, "simkl"), h.length - 1);
  assert.equal(authorityIndex(h, "anidb"), h.length);
  assert.equal(authorityIndex(h, "anime-planet"), h.length);
});

test("moreCorrect ranks, ties on same platform, ties on both-unranked", () => {
  const h = resolveHierarchy("anime");
  assert.equal(moreCorrect(h, "myanimelist", "kitsu"), "a");
  assert.equal(moreCorrect(h, "kitsu", "myanimelist"), "b");
  assert.equal(moreCorrect(h, "kitsu", "kitsu"), "tie");
  // anidb vs anime-planet — neither ranked → tie (escalate to user)
  assert.equal(moreCorrect(h, "anidb", "anime-planet"), "tie");
  // ranked vs unranked → ranked wins
  assert.equal(moreCorrect(h, "anidb", "kitsu"), "b");
});
