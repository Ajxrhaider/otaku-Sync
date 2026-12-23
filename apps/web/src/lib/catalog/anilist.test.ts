import { test } from "node:test";
import assert from "node:assert/strict";
import { mapMedia, stripDescription } from "./anilist.ts";

// A realistic AniList search row (shape matches the live GraphQL
// schema; captured fields only — the mapper is what's under test).
const FULL = {
  id: 5114,
  idMal: 5114,
  format: "TV",
  status: "FINISHED",
  episodes: 64,
  chapters: null,
  averageScore: 84,
  startDate: { year: 2010 },
  season: "FALL",
  seasonYear: 2010,
  genres: ["Action", "Adventure", "Comedy"],
  description:
    "Two brothers search for the <b>Philosopher's Stone</b>.\nNew line.",
  coverImage: { large: "https://s4.anilist.co/file/cover.jpg" },
  title: {
    romaji: "Fullmetal Alchemist: Brotherhood",
    english: "Fullmetal Alchemist: Brotherhood",
    native: "鋼の錬金師師 銃の術",
  },
};

test("maps a full AniList row with importer conventions", () => {
  const item = mapMedia(FULL, "anime");
  assert.ok(item);
  assert.equal(item.externalId, "5114");
  assert.equal(item.idMal, 5114);
  assert.equal(item.title, "Fullmetal Alchemist: Brotherhood");
  assert.equal(item.titleJapanese, "鋼の錬金師師 銃の術");
  assert.equal(item.format, "TV");
  assert.equal(item.mediaStatus, "FINISHED");
  assert.equal(item.episodes, 64);
  assert.equal(item.year, 2010); // seasonYear wins, like the importer
  assert.equal(item.averageScore, 84); // raw 0-100; display /10
  assert.deepEqual(item.genres, ["Action", "Adventure", "Comedy"]);
  assert.equal(
    item.description,
    "Two brothers search for the Philosopher's Stone. New line.",
  );
});

test("title fallback: english → romaji → id (importer rule)", () => {
  const noEnglish = mapMedia(
    {
      ...FULL,
      title: { romaji: "藤子・F・不二雄", english: null, native: null },
    },
    "anime",
  );
  assert.equal(noEnglish?.title, "藤子・F・不二雄");

  const bare = mapMedia(
    { ...FULL, title: { romaji: null, english: null, native: null } },
    "anime",
  );
  assert.equal(bare?.title, "5114"); // id as last resort, never null
});

test("null fields survive as nulls", () => {
  const minimal = mapMedia(
    { id: 1, title: { romaji: "Solo", english: null, native: null } },
    "manga",
  );
  assert.ok(minimal);
  assert.equal(minimal.kind, "manga");
  assert.equal(minimal.episodes, null);
  assert.equal(minimal.chapters, null);
  assert.equal(minimal.year, null);
  assert.equal(minimal.averageScore, null);
  assert.equal(minimal.coverUrl, null);
  assert.equal(minimal.description, null);
  assert.deepEqual(minimal.genres, []);
});

test("stripDescription drops tags, collapses space, truncates at 280", () => {
  assert.equal(stripDescription(null), null);
  assert.equal(stripDescription("<i>Hi</i>  there"), "Hi there");
  const long = stripDescription("x".repeat(400));
  assert.equal(long?.length, 280);
  assert.ok(long?.endsWith("…"));
});
