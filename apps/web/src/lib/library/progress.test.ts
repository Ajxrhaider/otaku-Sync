import { test } from "node:test";
import assert from "node:assert/strict";
import { stepProgress } from "./progress.ts";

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
