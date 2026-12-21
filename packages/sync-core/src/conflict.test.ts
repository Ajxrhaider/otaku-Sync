// packages/sync-core/src/conflict.test.ts
//
// Unit tests for the conflict engine: compareMutations (per-field
// recency), pickWinner, and resolveConflicts (the offline-sync merge
// rules that keep a mobile chapter update from clobbering a desktop
// episode update). node:test runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareMutations, pickWinner, resolveConflicts } from "./conflict.ts";
import type { ProgressMutation } from "./types.ts";

function mutation(
  overrides: Partial<ProgressMutation> & Pick<ProgressMutation, "id">,
): ProgressMutation {
  return {
    platform: "anilist",
    externalId: "12345",
    kind: "anime",
    surface: "web",
    updatedAt: "2026-12-01T00:00:00Z",
    set: { episode: 1 },
    ...overrides,
  };
}

test("later updatedAt wins regardless of input order", () => {
  const early = mutation({
    id: "a",
    updatedAt: "2026-12-01T10:00:00Z",
    set: { episode: 5 },
  });
  const late = mutation({
    id: "b",
    updatedAt: "2026-12-02T10:00:00Z",
    set: { episode: 6 },
  });

  assert.equal(pickWinner([early, late]).id, "b");
  assert.equal(pickWinner([late, early]).id, "b");
  assert.equal(compareMutations(late, early) > 0, true);
});

test("ties break on mutation id — deterministic, order-independent", () => {
  const at = "2026-12-01T10:00:00Z";
  const x = mutation({ id: "aaa", updatedAt: at });
  const y = mutation({ id: "bbb", updatedAt: at });

  assert.equal(pickWinner([x, y]).id, "bbb");
  assert.equal(pickWinner([y, x]).id, "bbb");
  assert.equal(compareMutations(x, y) < 0, true);
  assert.equal(compareMutations(x, x), 0);
});

test("per-field merge: offline chapter on phone + later episode on desktop both survive", () => {
  const phone = mutation({
    id: "m1",
    surface: "mobile",
    updatedAt: "2026-12-01T08:00:00Z",
    set: { chapter: 42 },
  });
  const desktop = mutation({
    id: "d1",
    surface: "desktop",
    updatedAt: "2026-12-01T09:00:00Z",
    set: { episode: 8 },
  });

  const [resolved] = resolveConflicts([phone, desktop]);
  assert.deepEqual(resolved.values, { episode: 8, chapter: 42 });
  assert.equal(resolved.sources.chapter, "m1");
  assert.equal(resolved.sources.episode, "d1");
});

test("per-field: same field keeps only the latest setter", () => {
  const older = mutation({
    id: "a",
    updatedAt: "2026-12-01T08:00:00Z",
    set: { status: "watching" },
  });
  const newer = mutation({
    id: "b",
    updatedAt: "2026-12-01T09:00:00Z",
    set: { status: "completed" },
  });

  const [resolved] = resolveConflicts([older, newer]);
  assert.equal(resolved.values.status, "completed");
  assert.equal(resolved.sources.status, "b");
});

test("grouping is per platform+externalId+kind", () => {
  const onAniList = mutation({
    id: "a",
    platform: "anilist",
    externalId: "1",
    set: { episode: 3 },
  });
  const onMal = mutation({
    id: "b",
    platform: "myanimelist",
    externalId: "1",
    set: { episode: 9 },
  });
  const manga = mutation({
    id: "c",
    platform: "anilist",
    externalId: "1",
    kind: "manga",
    set: { chapter: 7 },
  });

  const resolved = resolveConflicts([onAniList, onMal, manga]);
  assert.equal(resolved.length, 3);
  assert.deepEqual(resolved.map((r) => `${r.platform}/${r.kind}`).sort(), [
    "anilist/anime",
    "anilist/manga",
    "myanimelist/anime",
  ]);
});

test("input order never changes the resolved output", () => {
  const mutations = [
    mutation({
      id: "a",
      updatedAt: "2026-12-01T10:00:00Z",
      set: { episode: 1, status: "watching" },
    }),
    mutation({
      id: "b",
      updatedAt: "2026-12-01T11:00:00Z",
      set: { episode: 2 },
    }),
    mutation({
      id: "c",
      updatedAt: "2026-12-01T11:00:00Z",
      set: { status: "completed" },
    }),
  ];
  const forward = resolveConflicts(mutations);
  const backward = resolveConflicts([...mutations].reverse());
  assert.deepEqual(forward, backward);
  assert.equal(forward[0].values.episode, 2);
  assert.equal(forward[0].values.status, "completed");
});

test("invalid timestamps throw", () => {
  assert.throws(() =>
    pickWinner([mutation({ id: "x", updatedAt: "not-a-date" })]),
  );
  assert.throws(() =>
    resolveConflicts([mutation({ id: "x", updatedAt: "not-a-date" })]),
  );
});

test("pickWinner throws on empty input", () => {
  assert.throws(() => pickWinner([]));
});

test("mutations with an empty set contribute nothing", () => {
  const empty = mutation({
    id: "e",
    updatedAt: "2026-12-01T10:00:00Z",
    set: {},
  });
  const real = mutation({
    id: "r",
    updatedAt: "2026-12-01T09:00:00Z",
    set: { episode: 4 },
  });
  const resolved = resolveConflicts([empty, real]);
  assert.equal(resolved.length, 1);
  assert.deepEqual(resolved[0].values, { episode: 4 });
});
