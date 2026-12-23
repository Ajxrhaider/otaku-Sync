import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCatalogAdd } from "./add.ts";

const NOW = "2026-12-18T00:00:00.000Z";
const now = () => NOW;

const VALID = {
  kind: "anime",
  catalog: {
    externalId: "5114",
    title: "Fullmetal Alchemist: Brotherhood",
    titleRomaji: "Hagane no Renkinjutsushi",
    titleEnglish: "Fullmetal Alchemist: Brotherhood",
    titleJapanese: "鋼の錬金術師",
    format: "TV",
    mediaStatus: "FINISHED",
    episodes: 64,
    year: 2010,
    season: "fall",
    genres: ["Action", "Comedy"],
    coverUrl: "https://s4.anilist.co/file/cover.jpg",
  },
};

test("accepts a valid payload and stamps platform + now", () => {
  const r = parseCatalogAdd(VALID, now);
  assert.ok(r.ok);
  assert.equal(r.item.platform, "anilist");
  assert.equal(r.item.externalId, "5114");
  assert.equal(r.item.kind, "anime");
  assert.equal(r.item.status, "planned"); // default — never claimed progress
  assert.equal(r.item.progressAt, NOW);
  assert.equal(r.item.totalEpisodes, 64);
  assert.equal(r.item.year, 2010);
  assert.equal(r.item.season, "fall");
});

test("rejects junk: bad kind, missing title, non-numeric id", () => {
  assert.equal(parseCatalogAdd(null, now).ok, false);
  assert.equal(parseCatalogAdd({ kind: "ova" }, now).ok, false);
  assert.equal(
    parseCatalogAdd({ kind: "anime", catalog: { externalId: "1" } }, now).ok,
    false, // no title
  );
  assert.equal(
    parseCatalogAdd(
      { kind: "anime", catalog: { externalId: "abc", title: "X" } },
      now,
    ).ok,
    false,
  );
  assert.equal(
    parseCatalogAdd(
      { kind: "manga", catalog: { externalId: "1; DROP", title: "X" } },
      now,
    ).ok,
    false,
  );
});

test("unknown status falls back to planned; explicit valid status sticks", () => {
  const bad = parseCatalogAdd({ ...VALID, status: "bogus" }, now);
  assert.ok(bad.ok);
  assert.equal(bad.item.status, "planned");

  const good = parseCatalogAdd({ ...VALID, status: "watching" }, now);
  assert.ok(good.ok);
  assert.equal(good.item.status, "watching");
});

test("clamps and filters: genre cap, cover scheme, year range, bad season", () => {
  const r = parseCatalogAdd(
    {
      kind: "manga",
      catalog: {
        externalId: "30002",
        title: "T".repeat(400), // clamped to 300
        genres: [
          ...Array(40)
            .fill(null)
            .map((_, i) => `G${i}`),
          "Action",
        ],
        coverUrl: "javascript:alert(1)", // rejected — not http(s)
        year: 3000, // out of range → null
        season: "rainy", // unknown → null
        chapters: -5, // invalid → null
      },
    },
    now,
  );
  assert.ok(r.ok);
  assert.equal(r.item.title.length, 300);
  assert.equal(r.item.genres?.length, 25); // cap at 25
  assert.equal(r.item.coverUrl, null);
  assert.equal(r.item.year, null);
  assert.equal(r.item.season, null);
  assert.equal(r.item.totalChapters, null);
});
