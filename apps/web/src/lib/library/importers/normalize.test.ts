// apps/web/src/lib/library/importers/normalize.test.ts
//
// Fixture-level checks for the seven library importers' pure normalize
// functions: status mapping, progressAt extraction, totals, scores, and
// the cross-ids (altIds) that let one title match across platforms.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeMediaListItem } from "./anilist";
import { normalizeMalItem } from "./myanimelist";
import { normalizeKitsuPage } from "./kitsu";
import { normalizeRate } from "./shikimori";
import { normalizeSimklItem } from "./simkl";
import { normalizeMuItem } from "./mangaupdates";
import { normalizeBakaItem } from "./mangabaka";

describe("anilist normalize", () => {
  it("maps status, progress and idMal cross-id", () => {
    const item = normalizeMediaListItem({
      status: "CURRENT",
      progress: 7,
      progressVolumes: null,
      score: 83,
      updatedAt: 1764547200,
      startedAt: { year: 2025, month: 4, day: 5 },
      media: {
        id: 111,
        idMal: 222,
        type: "ANIME",
        status: "RELEASING",
        format: "TV",
        countryOfOrigin: "JP",
        season: "SPRING",
        seasonYear: 2025,
        averageScore: null,
        episodes: 24,
        chapters: null,
        volumes: null,
        genres: ["Action"],
        coverImage: { large: "https://x/y.jpg" },
        title: { romaji: "Kusuriya", english: "Apothecary", native: "薬屋" },
      },
    });
    assert.equal(item.status, "watching");
    assert.equal(item.episode, 7);
    assert.equal(item.score, 8.3);
    assert.equal(item.year, 2025);
    assert.equal(item.season, "spring");
    assert.equal(item.titleEnglish, "Apothecary");
    assert.deepEqual(item.altIds, { myanimelist: "222" });
    assert.ok(item.progressAt); // updatedAt epoch → ISO
  });

  it("maps finished → completed and null scores", () => {
    const item = normalizeMediaListItem({
      status: "COMPLETED",
      progress: 12,
      progressVolumes: null,
      score: null,
      updatedAt: null,
      startedAt: null,
      media: {
        id: 1,
        idMal: null,
        type: "MANGA",
        episodes: null,
        chapters: null,
        volumes: null,
        status: null,
        format: null,
        countryOfOrigin: "KR",
        season: null,
        seasonYear: null,
        genres: null,
        averageScore: null,
        title: { romaji: null, english: null, native: null },
        coverImage: null,
      },
    });
    assert.equal(item.status, "completed");
    assert.equal(item.episode, null);
    assert.equal(item.chapter, 12);
    assert.equal(item.score, null);
    assert.equal(item.country, "KR"); // countryOfOrigin rides along even sans format
  });
});

describe("myanimelist normalize", () => {
  it("maps list_status, totals and updated_at", () => {
    const item = normalizeMalItem(
      {
        node: {
          id: 99,
          title: "Frieren",
          alternative_titles: { en: "Frieren", ja: "葬送のフリーレン" },
          num_episodes: 28,
          updated_at: "2026-01-02T03:04:05Z",
        },
        list_status: { status: "watching", score: 9, num_episodes_watched: 5 },
      },
      "anime",
    );
    assert.equal(item.status, "watching");
    assert.equal(item.episode, 5);
    assert.equal(item.score, 9);
    assert.equal(item.totalEpisodes, 28);
    assert.equal(item.progressAt, "2026-01-02T03:04:05Z");
    assert.equal(item.titleEnglish, "Frieren");
  });

  it("maps reading/completed for manga with chapter totals", () => {
    const item = normalizeMalItem(
      {
        node: { id: 5, title: "Berserk", num_chapters: 380, num_volumes: 42 },
        list_status: { status: "completed", num_chapters_read: 380 },
      },
      "manga",
    );
    assert.equal(item.status, "completed");
    assert.equal(item.chapter, 380);
    assert.equal(item.totalChapters, 380);
    assert.equal(item.totalVolumes, 42);
  });
});

describe("kitsu normalize", () => {
  it("maps canonical statuses and progress counts", () => {
    const item = normalizeKitsuPage({
      data: [
        {
          id: "1",
          type: "library-entries",
          attributes: {
            status: "current",
            progress: 4,
            progressed_at: "2026-05-05T00:00:00.000Z",
            rating: "8.5" as unknown as number,
          },
          relationships: { anime: { data: { id: "m1" } } },
        },
      ],
      included: [
        {
          id: "m1",
          type: "anime",
          attributes: {
            episodeCount: 12,
            canonicalTitle: "Aria",
            startDate: null,
            endDate: null,
            subtype: "TV",
            ageRating: null,
            ageRatingGuide: null,
            synopsis: null,
            youtubeVideoId: null,
            showType: null,
            status: null,
            posterImage: null,
            coverImage: null,
            popularityRank: null,
            ratingRank: null,
            averageRating: null,
            userCount: null,
            favoritesCount: null,
            characterCount: null,
            anidbId: null,
            mappings: null,
            tags: null,
          } as never,
        },
      ],
    })[0]!;
    assert.equal(item.status, "watching");
    assert.equal(item.episode, 4);
    assert.equal(item.score, 8.5);
    assert.equal(item.totalEpisodes, 12);
    assert.equal(item.progressAt, "2026-05-05T00:00:00.000Z");
  });

  it("maps manga block and chapters", () => {
    const item = normalizeKitsuPage({
      data: [
        {
          id: "2",
          type: "library-entries",
          attributes: {
            status: "completed",
            progress: 100,
            rating: null,
            progressed_at: null,
          },
          relationships: { manga: { data: { id: "m2" } } },
        },
      ],
      included: [
        {
          id: "m2",
          type: "manga",
          attributes: {
            chapterCount: 100,
            canonicalTitle: "Monster",
            startDate: null,
            endDate: null,
            subtype: "manga",
          } as never,
        },
      ],
    })[0]!;
    assert.equal(item.status, "completed");
    assert.equal(item.chapter, 100);
    assert.equal(item.totalChapters, 100);
  });
});

describe("shikimori normalize", () => {
  it("maps rate status, progress and updated_at", () => {
    const item = normalizeRate(
      {
        target_id: 55,
        target_type: "Anime",
        status: "watching",
        score: 8,
        episodes: 3,
        updated_at: "2026-02-02T10:00:00Z",
      },
      {
        id: 55,
        episodes: 12,
        name: "Title",
        english: "Title EN",
        image: { original: "o.jpg" },
      },
    );
    assert.equal(item.status, "watching");
    assert.equal(item.episode, 3);
    assert.equal(item.score, 8);
    assert.equal(item.progressAt, "2026-02-02T10:00:00Z");
    assert.equal(item.totalEpisodes, 12);
    assert.equal(item.coverUrl, "o.jpg");
  });

  it("maps dropped → dropped, planned → planned", () => {
    assert.equal(
      normalizeRate(
        { target_id: 1, target_type: "Anime", status: "dropped" },
        undefined,
      ).status,
      "dropped",
    );
    assert.equal(
      normalizeRate(
        { target_id: 1, target_type: "Manga", status: "planned" },
        undefined,
      ).status,
      "planned",
    );
  });
});

describe("simkl normalize", () => {
  it("maps anime statuses, keeps 0-10 scores and the MAL cross-id", () => {
    const item = normalizeSimklItem({
      show: {
        ids: { simkl: 123, mal: 456 },
        title: "Solo Leveling",
        poster: "ab.jpg",
      },
      status: "watching",
      last_watched: 6,
      total_episodes_count: 12,
      user_rating: 8,
      last_watched_at: "2026-03-03T20:00:00Z",
    });
    assert.equal(item.status, "watching");
    assert.equal(item.episode, 6);
    assert.equal(item.score, 8); // Simkl user_rating is 1-10, already our scale
    assert.equal(item.progressAt, "2026-03-03T20:00:00Z");
    assert.deepEqual(item.altIds, { myanimelist: "456" });
    assert.ok(item.coverUrl?.includes("ab.jpg"));
  });

  it("maps completed and drops → dropped", () => {
    assert.equal(
      normalizeSimklItem({ show: { ids: {}, title: "x" }, status: "completed" })
        .status,
      "completed",
    );
    assert.equal(
      normalizeSimklItem({
        show: { ids: {}, title: "x" },
        status: "dropped",
      }).status,
      "dropped",
    );
  });
});

describe("mangaupdates normalize", () => {
  it("maps list status, chapter progress and dates", () => {
    const item = normalizeMuItem(
      {
        series: {
          id: "11",
          title: "Vagabond",
          genres: [{ genre: "Drama" }],
          image: { url: "m.jpg" },
        },
        status: { chapter: 42 },
        last_updated: "2026-04-04T00:00:00Z",
      },
      0,
    );
    assert.ok(item);
    assert.equal(item.status, "watching"); // MU list 0 "Reading" → canonical watching
    assert.equal(item.chapter, 42);
    assert.equal(item.progressAt, "2026-04-04T00:00:00Z");
    assert.equal(item.coverUrl, "m.jpg");
    assert.deepEqual(item.genres, ["Drama"]);
  });

  it("maps Wish to planned; custom lists to null status", () => {
    assert.equal(
      normalizeMuItem({ series: { id: "1", title: "x" } }, 1)?.status,
      "planned",
    );
    assert.equal(
      normalizeMuItem({ series: { id: "1", title: "x" } }, 99)?.status,
      null,
    );
  });
});

describe("mangabaka normalize", () => {
  it("maps rating/100 → score/10, totals as numbers, source cross-ids", () => {
    const item = normalizeBakaItem({
      id: 7,
      series_id: 101,
      state: "reading",
      rating: 90,
      progress_chapter: 12,
      progress_volume: 2,
      Series: {
        id: 101,
        title: "Blue Box",
        native_title: "アオハル",
        romanized_title: "Aoharu",
        year: 2021,
        status: "releasing",
        type: "manga",
        total_chapters: "175",
        final_volume: "18",
        genres_v2: [{ name: "Drama" }, { name: "Romance" }],
        cover: { raw: { url: "b.jpg" } },
        source: {
          my_anime_list: { id: 1001 },
          anilist: { id: 2002 },
        },
      },
    });
    assert.equal(item.status, "watching"); // Baka "reading" → canonical watching
    assert.equal(item.chapter, 12);
    assert.equal(item.volume, 2);
    assert.equal(item.score, 9);
    assert.equal(item.totalChapters, 175);
    assert.equal(item.totalVolumes, 18);
    assert.equal(item.title, "Blue Box");
    assert.equal(item.titleEnglish, null); // entry has no english title field
    assert.equal(item.titleRomaji, "Aoharu");
    assert.equal(item.titleJapanese, "アオハル");
    assert.deepEqual(item.genres, ["Drama", "Romance"]);
    assert.deepEqual(item.altIds, {
      myanimelist: "1001",
      anilist: "2002",
    });
    assert.equal(item.year, 2021);
    assert.equal(item.progressAt, null); // BakaLibraryEntry carries no updated_at
  });
});
