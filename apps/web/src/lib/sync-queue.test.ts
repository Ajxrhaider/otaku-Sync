// apps/web/src/lib/sync-queue.test.ts
//
// Offline queue semantics: idempotent enqueue, the per-user cap, the
// per-field timestamp resolver view, group removal for flush, and the
// flush plan (one merged write per title — never N conflicting pushes).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ProgressMutation, ResolvedProgress } from "@otaku-sync/sync-core";
import {
  MAX_QUEUE_PER_USER,
  clearQueue,
  enqueue,
  flushPlan,
  listResolved,
  queueLength,
  removeGroup,
} from "./sync-queue";

function mutation(
  id: string,
  overrides: Partial<ProgressMutation> = {},
): ProgressMutation {
  return {
    id,
    platform: "anilist",
    externalId: "100",
    kind: "anime",
    surface: "web",
    updatedAt: "2026-12-18T10:00:00.000Z",
    set: { episode: 5 },
    ...overrides,
  };
}

// Each test uses a unique user id — the store is a module-level Map and
// tests share the process.
let userSeq = 0;
const freshUser = () => `u-queue-test-${++userSeq}`;

describe("sync-queue enqueue", () => {
  it("is idempotent by mutation id (re-submit replaces)", () => {
    const u = freshUser();
    assert.equal(enqueue(u, mutation("m1")), true);
    assert.equal(enqueue(u, mutation("m1", { set: { episode: 9 } })), true);
    assert.equal(queueLength(u), 1);
    const [resolved] = listResolved(u);
    assert.equal(resolved.values.episode, 9);
    clearQueue(u);
  });

  it("caps the queue at MAX_QUEUE_PER_USER and reports full", () => {
    const u = freshUser();
    for (let i = 0; i < MAX_QUEUE_PER_USER; i++) {
      assert.equal(enqueue(u, mutation(`m${i}`)), true);
    }
    assert.equal(enqueue(u, mutation("overflow")), false);
    assert.equal(queueLength(u), MAX_QUEUE_PER_USER);
    clearQueue(u);
  });
});

describe("sync-queue resolved view", () => {
  it("merges per field: chapter and volume edits to one title both survive", () => {
    const u = freshUser();
    enqueue(
      u,
      mutation("a", {
        set: { chapter: 12 },
        kind: "manga",
        updatedAt: "2026-12-18T09:00:00.000Z",
      }),
    );
    enqueue(
      u,
      mutation("b", {
        set: { volume: 3 },
        kind: "manga",
        updatedAt: "2026-12-18T10:00:00.000Z",
      }),
    );
    // Same title, different fields → ONE resolved row carrying both.
    const rows = listResolved(u);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].values.chapter, 12);
    assert.equal(rows[0].values.volume, 3);
    clearQueue(u);
  });

  it("newest timestamp wins within one field", () => {
    const u = freshUser();
    enqueue(
      u,
      mutation("old", {
        set: { episode: 3 },
        updatedAt: "2026-12-18T08:00:00.000Z",
      }),
    );
    enqueue(
      u,
      mutation("new", {
        set: { episode: 8 },
        updatedAt: "2026-12-18T11:00:00.000Z",
      }),
    );
    const [row] = listResolved(u);
    assert.equal(row.values.episode, 8);
    assert.equal(row.sources.episode, "new");
    clearQueue(u);
  });
});

describe("removeGroup (flush bookkeeping)", () => {
  it("drops only the matching title's mutations", () => {
    const u = freshUser();
    enqueue(u, mutation("t1", { externalId: "100" }));
    enqueue(u, mutation("t2", { externalId: "100", set: { episode: 6 } }));
    enqueue(u, mutation("t3", { externalId: "200", set: { episode: 2 } }));
    assert.equal(removeGroup(u, "anilist", "100", "anime"), 2);
    assert.equal(queueLength(u), 1);
    clearQueue(u);
  });
});

describe("flushPlan", () => {
  it("emits one merged mutation per title and skips empty sets", () => {
    const resolved: ResolvedProgress[] = [
      {
        platform: "anilist",
        externalId: "100",
        kind: "anime",
        values: { episode: 9, status: "watching" },
        sources: { episode: "m2", status: "m1" },
      },
      {
        platform: "kitsu",
        externalId: "200",
        kind: "manga",
        values: {}, // nothing to say — never pushed
        sources: {},
      },
    ];
    const plan = flushPlan(resolved, "2066-01-01T00:00:00.000Z");
    assert.equal(plan.length, 1);
    const [m] = plan;
    assert.equal(m.platform, "anilist");
    assert.equal(m.kind, "anime");
    assert.deepEqual(m.set, { episode: 9, status: "watching" });
    assert.equal(m.surface, "web");
    assert.ok(m.id.startsWith("flush:anilist:100:anime:"));
    // Pure: identical input → identical output.
    assert.deepEqual(flushPlan(resolved, "2066-01-01T00:00:00.000Z"), plan);
  });
});
