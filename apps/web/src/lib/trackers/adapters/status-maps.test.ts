// apps/web/src/lib/trackers/adapters/status-maps.test.ts
//
// Round-trip + table coverage for the provider status maps. Run via
// `pnpm --filter web test` (tsx --test → node:test runner).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WATCH_STATUSES,
  type Platform,
  type WatchStatus,
} from "@otaku-sync/sync-core";
import {
  MU_LIST_IDS,
  derivedCreateStatus,
  fromProviderStatus,
  toProviderStatus,
} from "./status-maps";

// Platforms with adapters (anime/manga both directions where applicable).
const ADAPTER_PLATFORMS: Platform[] = [
  "anilist",
  "myanimelist",
  "kitsu",
  "shikimori",
  "simkl",
  "mangaupdates",
  "mangabaka",
];

test("every WatchStatus maps to a provider value on every adapter platform", () => {
  for (const platform of ADAPTER_PLATFORMS) {
    for (const status of WATCH_STATUSES) {
      for (const kind of ["anime", "manga"] as const) {
        // Simkl is anime-only at the adapter level; its table still maps.
        const provider = toProviderStatus(platform, status, kind);
        assert.ok(
          provider && provider.length > 0,
          `${platform}/${kind}/${status} produced no provider status`,
        );
      }
    }
  }
});

test("to → from round-trips back to the same WatchStatus", () => {
  for (const platform of ADAPTER_PLATFORMS) {
    for (const status of WATCH_STATUSES) {
      const provider = toProviderStatus(platform, status, "anime");
      assert.ok(provider);
      assert.equal(
        fromProviderStatus(platform, provider),
        status,
        `${platform}: ${provider} did not round-trip`,
      );
    }
  }
});

test("MyAnimeList anime and manga vocabularies differ correctly", () => {
  assert.equal(
    toProviderStatus("myanimelist", "watching", "anime"),
    "watching",
  );
  assert.equal(toProviderStatus("myanimelist", "watching", "manga"), "reading");
  assert.equal(
    toProviderStatus("myanimelist", "planned", "anime"),
    "plan_to_watch",
  );
  assert.equal(
    toProviderStatus("myanimelist", "planned", "manga"),
    "want_to_read",
  );
  // Reverse accepts both vocabularies.
  assert.equal(fromProviderStatus("myanimelist", "reading"), "watching");
  assert.equal(fromProviderStatus("myanimelist", "want_to_read"), "planned");
});

test("MangaUpdates list ids match Mihon's constants (0 Reading … 4 On Hold)", () => {
  assert.equal(toProviderStatus("mangaupdates", "watching", "manga"), "0");
  assert.equal(toProviderStatus("mangaupdates", "planned", "manga"), "1");
  assert.equal(toProviderStatus("mangaupdates", "completed", "manga"), "2");
  assert.equal(toProviderStatus("mangaupdates", "dropped", "manga"), "3");
  assert.equal(toProviderStatus("mangaupdates", "paused", "manga"), "4");
  assert.equal(MU_LIST_IDS.watching, "0");
});

test("simkl uses 'hold' (not on_hold) and 'plantowatch'", () => {
  assert.equal(toProviderStatus("simkl", "paused", "anime"), "hold");
  assert.equal(toProviderStatus("simkl", "planned", "anime"), "plantowatch");
  assert.equal(fromProviderStatus("simkl", "hold"), "paused");
});

test("platforms without adapters map to undefined (honest no-op)", () => {
  assert.equal(toProviderStatus("anidb", "watching", "anime"), undefined);
  assert.equal(
    toProviderStatus("anime-planet", "watching", "anime"),
    undefined,
  );
});

test("derivedCreateStatus: progress implies watching, zero implies planned", () => {
  assert.equal(derivedCreateStatus({ episode: 5 }), "watching");
  assert.equal(derivedCreateStatus({ chapter: 12 }), "watching");
  assert.equal(derivedCreateStatus({ episode: 0 }), "planned");
  assert.equal(derivedCreateStatus({}), "planned");
});

test("fromProviderStatus returns undefined for unknown provider values", () => {
  assert.equal(fromProviderStatus("anilist", "NOT_A_STATUS"), undefined);
  const unknown: WatchStatus | undefined = fromProviderStatus(
    "kitsu",
    "definitely-wrong",
  );
  assert.equal(unknown, undefined);
});
