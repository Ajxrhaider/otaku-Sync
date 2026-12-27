// apps/web/src/lib/library/fanout.test.ts
//
// Fan-out policy: every mapped platform except the source, failures
// isolated per target, empty canonical values never pushed.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AdapterRegistry, ProgressMutation } from "@otaku-sync/sync-core";
import { fanOutEntry, fanoutMutation } from "./fanout";

function fakeRegistry(behaviors: Record<string, "ok" | "auth" | "down">): {
  registry: AdapterRegistry;
  applied: string[];
} {
  const applied: string[] = [];
  const map = new Map();
  for (const [platform, behavior] of Object.entries(behaviors)) {
    map.set(platform, {
      capabilities: { write: true, read: false },
      getToken: async () => "t",
      getProgress: async () => ({ ok: false, status: 501 }) as never,
      applyProgress: async (mutation: ProgressMutation) => {
        if (behavior === "auth") {
          // Provider rejected the stored token — adapters return this
          // sentinel; pushMutation maps it to 403.
          return {
            ok: false,
            appliedAt: new Date().toISOString(),
            error: "unauthorized",
          } as never;
        }
        if (behavior === "down") {
          throw new Error("provider exploded");
        }
        applied.push(`${platform}:${mutation.externalId}`);
        return {
          ok: true,
          appliedAt: new Date().toISOString(),
          remoteId: `${platform}-1`,
        };
      },
    });
  }
  return { registry: map as unknown as AdapterRegistry, applied };
}

const animeEntry = {
  id: "entry-1",
  kind: "anime" as const,
  status: "watching",
  episode: 7,
  chapter: null,
  volume: null,
  score: 8.5,
  progressSource: "anilist",
  updatedAt: new Date("2026-12-01T00:00:00Z"),
  platformIds: { anilist: "100", myanimelist: "200", kitsu: "300" },
};

describe("fanoutMutation", () => {
  it("builds an episode set for anime and chapter/volume for manga", () => {
    const anime = fanoutMutation(animeEntry, "myanimelist", "200");
    assert.equal(anime.kind, "anime");
    assert.deepEqual(anime.set, {
      episode: 7,
      status: "watching",
      score: 8.5,
    });

    const manga = fanoutMutation(
      { ...animeEntry, kind: "manga", chapter: 12, volume: 2 },
      "myanimelist",
      "200",
    );
    assert.equal(manga.kind, "manga");
    assert.deepEqual(manga.set, {
      chapter: 12,
      volume: 2,
      status: "watching",
      score: 8.5,
    });
  });

  it("omits null progress fields (status-only is valid)", () => {
    const m = fanoutMutation(
      { ...animeEntry, episode: null, score: null },
      "kitsu",
      "300",
    );
    assert.deepEqual(m.set, { status: "watching" });
  });

  it("carries the canonical score; omitted when unrated", () => {
    const withScore = fanoutMutation(animeEntry, "kitsu", "300");
    assert.equal(withScore.set.score, 8.5);
    const unrated = fanoutMutation(
      { ...animeEntry, score: null },
      "kitsu",
      "300",
    );
    assert.equal("score" in unrated.set, false);
  });
});

describe("fanOutEntry", () => {
  it("pushes to every mapped platform except the progress source", async () => {
    const { registry, applied } = fakeRegistry({
      myanimelist: "ok",
      kitsu: "ok",
      anilist: "ok",
    });
    const results = await fanOutEntry("u1", animeEntry, { registry });
    assert.deepEqual(results.map((r) => r.platform).sort(), [
      "kitsu",
      "myanimelist",
    ]);
    assert.equal(
      results.every((r) => r.ok),
      true,
    );
    assert.deepEqual(applied.sort(), ["kitsu:300", "myanimelist:200"]);
  });

  it("honors an explicit except (the platform just supplied the value)", async () => {
    const { registry, applied } = fakeRegistry({
      myanimelist: "ok",
      kitsu: "ok",
    });
    await fanOutEntry("u1", animeEntry, { registry, except: "myanimelist" });
    assert.deepEqual(applied, ["kitsu:300"]);
  });

  it("isolates failures: one provider down does not stop the rest", async () => {
    const { registry, applied } = fakeRegistry({
      myanimelist: "auth",
      kitsu: "ok",
    });
    const results = await fanOutEntry("u1", animeEntry, { registry });
    const mal = results.find((r) => r.platform === "myanimelist");
    const kitsu = results.find((r) => r.platform === "kitsu");
    assert.equal(mal?.ok, false);
    assert.equal(mal?.httpStatus, 403);
    assert.equal(kitsu?.ok, true);
    assert.deepEqual(applied, ["kitsu:300"]);
  });

  it("skips targets with nothing to say (no fields set)", async () => {
    const { registry, applied } = fakeRegistry({ myanimelist: "ok" });
    const results = await fanOutEntry(
      "u1",
      { ...animeEntry, episode: null, status: null, score: null },
      { registry },
    );
    assert.deepEqual(results, []);
    assert.deepEqual(applied, []);
  });

  it("still pushes a score-only fanout (unrated entries skip)", async () => {
    const { registry, applied } = fakeRegistry({ myanimelist: "ok" });
    const results = await fanOutEntry(
      "u1",
      {
        ...animeEntry,
        episode: null,
        status: null,
        platformIds: { myanimelist: "200" },
      },
      { registry },
    );
    assert.equal(results.length, 1);
    assert.equal(results[0]?.ok, true);
    assert.deepEqual(applied, ["myanimelist:200"]);
  });
});
