// apps/web/src/lib/library/title-synonyms.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildManamiIndex,
  idsFromSources,
  loadManamiIndex,
  manamiLookup,
  resetManamiIndexForTests,
  MANAMI_DATABASE_URL,
} from "./title-synonyms.ts";
import { normalizeTitle } from "./match.ts";

const FIXTURE = {
  data: [
    {
      title: "A Sense of Enjoyment",
      synonyms: ["Plaything", "エンジョイ感"],
      sources: [
        "https://myanimelist.net/anime/51121",
        "https://anilist.co/anime/166788",
        "https://kitsu.app/anime/52931",
      ],
    },
    {
      title: "Steins;Gate",
      synonyms: ["STEINS GATE", "シュタインズ・ゲート"],
      sources: ["https://anilist.co/anime/9253"],
    },
    {
      title: "No Ids Work",
      synonyms: ["Lone Title"],
      sources: ["https://example.com/nothing"],
    },
  ],
};

function mockFetcher(body: unknown, opts: { ok?: boolean } = {}) {
  let calls = 0;
  const fetcher = (async () => {
    calls += 1;
    if (opts.ok === false) return { ok: false, status: 404 } as Response;
    return {
      ok: true,
      json: async () => body,
    } as Response;
  }) as typeof fetch;
  return { fetcher, calls: () => calls };
}

test("buildManamiIndex maps every synonym to the same group", () => {
  const index = buildManamiIndex(FIXTURE);
  const byPlaything = index.get("plaything");
  const byCanonical = index.get(normalizeTitle("A Sense of Enjoyment"));
  assert.ok(byPlaything, "synonym resolves");
  assert.equal(byPlaything, byCanonical, "synonym and title share the group");
  assert.equal(byPlaything.canonical, normalizeTitle("A Sense of Enjoyment"));
  assert.ok(byPlaything.titles.includes("plaything"));
  assert.deepEqual(byPlaything.ids, {
    myanimelist: "51121",
    anilist: "166788",
    kitsu: "52931",
  });
});

test("normalizeTitle keys absorb case/punctuation (Steins;Gate)", () => {
  const index = buildManamiIndex(FIXTURE);
  assert.ok(index.get("steins gate"));
  assert.ok(index.get("steins gate"), "synonym STEINS GATE → same key");
  assert.equal(index.get("steins gate")?.canonical, "steins gate");
});

test("idsFromSources: partial sources only set known platforms", () => {
  const ids = idsFromSources([
    "https://anilist.co/anime/9253",
    "https://example.com/x",
  ]);
  assert.deepEqual(ids, { anilist: "9253" });
  assert.deepEqual(idsFromSources([]), {});
});

test("malformed documents build an empty index, never throw", () => {
  assert.equal(buildManamiIndex({}).size, 0);
  assert.equal(buildManamiIndex({ data: "nope" }).size, 0);
  assert.equal(
    buildManamiIndex({ data: [null, 42, { synonyms: [1] }] }).size,
    0,
  );
});

test("loadManamiIndex caches: one fetch across repeated lookups", async () => {
  resetManamiIndexForTests();
  const m = mockFetcher(FIXTURE);
  const a = await loadManamiIndex(m.fetcher);
  const b = await loadManamiIndex(m.fetcher);
  assert.ok(a);
  assert.equal(a, b, "same cached index object");
  assert.equal(m.calls(), 1, "second load served from cache");

  const group = await manamiLookup("Plaything", m.fetcher);
  assert.equal(group?.canonical, normalizeTitle("A Sense of Enjoyment"));
  assert.equal(m.calls(), 1, "lookup reuses the cache");
});

test("fetch failure → null, and the next call retries", async () => {
  resetManamiIndexForTests();
  const bad = mockFetcher(null, { ok: false });
  assert.equal(await loadManamiIndex(bad.fetcher), null);
  assert.equal(await loadManamiIndex(bad.fetcher), null);
  assert.equal(bad.calls(), 2, "failures are not cached");

  const good = mockFetcher(FIXTURE);
  assert.ok(await loadManamiIndex(good.fetcher), "recovers after failure");
  resetManamiIndexForTests();
});

test("unknown title and unreachable network are both null, never throw", async () => {
  resetManamiIndexForTests();
  const m = mockFetcher(FIXTURE);
  assert.equal(await manamiLookup("Completely Unknown Show", m.fetcher), null);

  resetManamiIndexForTests();
  const exploding = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  assert.equal(await manamiLookup("anything", exploding), null);
  resetManamiIndexForTests();
});

test("published download URL targets the releases asset", () => {
  assert.match(MANAMI_DATABASE_URL, /releases\/latest\/download\//);
  assert.match(MANAMI_DATABASE_URL, /anime-offline-database-minified\.json$/);
});
