// apps/web/src/lib/trackers/adapters/builders.test.ts
//
// Unit tests for the pure request builders the adapters call before any
// network/credential work — these pin the exact wire shapes (MAL form
// fields, AniList dynamic variables, MU array bodies, Simkl deltas) so a
// refactor can't silently change what providers receive. Run via
// `pnpm --filter web test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAnilistPush } from "./anilist";
import { buildMalForm } from "./myanimelist";
import { buildMuUpdateBody, muListId } from "./mangaupdates";
import { episodeDelta } from "./simkl";
import { progressOverrides } from "./shikimori";
import { kitsuRatingTwenty } from "./kitsu";

// ── AniList ──────────────────────────────────────────────────────────────

test("anilist: episode-only push declares no status variable", () => {
  const push = buildAnilistPush(123, { episode: 5 }, "anime");
  assert.ok(push);
  assert.equal(push.variables.progress, 5);
  assert.equal("status" in push.variables, false);
  assert.ok(!push.query.includes("$status"));
});

test("anilist: status+episode push declares both, mapped to the enum", () => {
  const push = buildAnilistPush(
    123,
    { episode: 5, status: "watching" },
    "anime",
  );
  assert.ok(push);
  assert.equal(push.variables.status, "CURRENT");
  assert.equal(push.variables.progress, 5);
  assert.ok(push.query.includes("$status: MediaListStatus"));
});

test("anilist: manga push maps chapter→progress and volume→progressVolumes", () => {
  const push = buildAnilistPush(7, { chapter: 42, volume: 4 }, "manga");
  assert.ok(push);
  assert.equal(push.variables.progress, 42);
  assert.equal(push.variables.volumes, 4);
  assert.ok(push.query.includes("progressVolumes: $volumes"));
});

test("anilist: empty set returns null (nothing-to-set)", () => {
  assert.equal(buildAnilistPush(1, {}, "anime"), null);
});

// ── MyAnimeList ──────────────────────────────────────────────────────────

test("mal: anime progress uses num_watched_episodes + derived status", () => {
  const body = buildMalForm({ episode: 9 }, "anime");
  assert.equal(body.get("num_watched_episodes"), "9");
  // create-safe: progress-only gets a derived status
  assert.equal(body.get("status"), "watching");
});

test("mal: manga uses num_chapters_read / num_volumes_read", () => {
  const body = buildMalForm({ chapter: 12, volume: 2 }, "manga");
  assert.equal(body.get("num_chapters_read"), "12");
  assert.equal(body.get("num_volumes_read"), "2");
  assert.equal(body.get("status"), "reading"); // manga vocab, derived
  assert.equal(body.get("num_watched_episodes"), null);
});

test("mal: explicit status is kept, not overwritten by derivation", () => {
  const body = buildMalForm({ episode: 3, status: "paused" }, "anime");
  assert.equal(body.get("status"), "on_hold");
});

test("mal: status-only mutation carries no progress fields", () => {
  const body = buildMalForm({ status: "completed" }, "anime");
  assert.equal(body.get("status"), "completed");
  assert.equal(body.get("num_watched_episodes"), null);
});

// ── MangaUpdates ─────────────────────────────────────────────────────────

test("mu: explicit status wins for the list id", () => {
  assert.equal(muListId({ status: "paused" }, { list_id: 0 }), 4);
  assert.equal(muListId({ status: "watching" }, null), 0);
});

test("mu: falls back to existing list, then derived (progress → Reading)", () => {
  assert.equal(muListId({}, { list_id: 2 }), 2);
  assert.equal(muListId({ chapter: 5 }, null), 0); // Reading
  assert.equal(muListId({}, null), 1); // Wish
});

test("mu: status-only update preserves the existing read chapter", () => {
  const body = buildMuUpdateBody(
    99,
    4,
    { status: "paused" },
    {
      list_id: 0,
      status: { chapter: 17 },
    },
  );
  assert.deepEqual(body.series, { id: 99 });
  assert.equal(body.list_id, 4);
  assert.deepEqual(body.status, { chapter: 17 }); // no rewind
});

test("mu: chapter update sends the new chapter (existing ignored)", () => {
  const body = buildMuUpdateBody(
    99,
    0,
    { chapter: 20 },
    {
      list_id: 0,
      status: { chapter: 17 },
    },
  );
  assert.deepEqual(body.status, { chapter: 20 });
});

// ── Simkl ────────────────────────────────────────────────────────────────

test("simkl: delta adds only the new episodes when count is known", () => {
  assert.deepEqual(episodeDelta(3, 5), { add: [4, 5], remove: [] });
  assert.deepEqual(episodeDelta(5, 3), { add: [], remove: [4, 5] });
  assert.deepEqual(episodeDelta(5, 5), { add: [], remove: [] });
});

test("simkl: unknown count → idempotent full add, never a guessed remove", () => {
  assert.deepEqual(episodeDelta(null, 3), { add: [1, 2, 3], remove: [] });
  assert.deepEqual(episodeDelta(null, 0), { add: [], remove: [] });
});

// ── Shikimori ────────────────────────────────────────────────────────────

test("shikimori: overrides split by kind (episodes vs chapters/volumes)", () => {
  const anime = progressOverrides({
    id: "x",
    platform: "shikimori",
    externalId: "1",
    kind: "anime",
    surface: "web",
    updatedAt: "2026-12-18T00:00:00Z",
    set: { episode: 8, status: "watching" },
  });
  assert.deepEqual(anime, { status: "watching", episodes: 8 });

  const manga = progressOverrides({
    id: "y",
    platform: "shikimori",
    externalId: "2",
    kind: "manga",
    surface: "web",
    updatedAt: "2026-12-18T00:00:00Z",
    set: { chapter: 30, volume: 3 },
  });
  assert.deepEqual(manga, { chapters: 30, volumes: 3 });
  assert.equal("episodes" in manga, false);
});

// ── Score push-out ───────────────────────────────────────────────────────

test("anilist: score pushes raw POINT_100 (×10) with the raw variant pinned", () => {
  const push = buildAnilistPush(123, { score: 8.3 }, "anime");
  assert.ok(push);
  assert.equal(push.variables.score, 83);
  assert.ok(push.query.includes("$score: Int"));
  assert.ok(push.query.includes("scoreRawVariant: POINT_100"));
});

test("mal: score is the integer 0-10 form field", () => {
  const body = buildMalForm({ score: 8.6 }, "anime");
  assert.equal(body.get("score"), "9");
});

test("shikimori: score rides into the user_rate PUT as an int", () => {
  const out = progressOverrides({
    id: "z",
    platform: "shikimori",
    externalId: "3",
    kind: "anime",
    surface: "web",
    updatedAt: "2026-12-18T00:00:00Z",
    set: { score: 7.5 },
  });
  assert.deepEqual(out, { score: 8 });
});

test("kitsu: ratingTwenty is ×2 clamped into 2..20; unrated omitted", () => {
  assert.equal(kitsuRatingTwenty(8.3), 17);
  assert.equal(kitsuRatingTwenty(10), 20);
  assert.equal(kitsuRatingTwenty(0.5), 2); // clamps up to one star
  assert.equal(kitsuRatingTwenty(0), null); // unrated
});
