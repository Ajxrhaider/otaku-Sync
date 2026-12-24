import { test } from "node:test";
import assert from "node:assert/strict";
import { stepProgress, isStale, type ImportProgress } from "./progress.ts";

test("steps a known position by ±1", () => {
  assert.equal(stepProgress(12, 24, 1), 13);
  assert.equal(stepProgress(12, 24, -1), 11);
});

test("first plus from an untracked entry lands on 1", () => {
  assert.equal(stepProgress(null, 24, 1), 1);
});

test("never steps below zero", () => {
  assert.equal(stepProgress(0, 24, -1), 0);
  assert.equal(stepProgress(null, 24, -1), 0);
});

test("clamps at a known total", () => {
  assert.equal(stepProgress(24, 24, 1), 24);
  assert.equal(stepProgress(23, 24, 1), 24);
});

test("unknown total (null or 0) means no upper bound", () => {
  assert.equal(stepProgress(999, null, 1), 1000);
  assert.equal(stepProgress(5, 0, 1), 6);
});

const base: ImportProgress = {
  phase: "ingesting",
  currentPlatform: "myanimelist",
  platforms: [],
  itemsTotal: 100,
  itemsDone: 40,
  startedAt: 1_000,
  updatedAt: 10_000,
};

test("isStale: null runs and old runs are stale, fresh runs are not", () => {
  assert.equal(isStale(null, 10_000), true);
  assert.equal(isStale(base, 10_000 + 29_999), false);
  assert.equal(isStale(base, 10_000 + 30_001), true);
  assert.equal(isStale(base, 10_000 + 5_000, 4_000), true);
});

test("isStale: a just-patched run stays fresh across polling", () => {
  const now = base.updatedAt + 500; // user polls every 500ms
  assert.equal(isStale(base, now), false);
});
