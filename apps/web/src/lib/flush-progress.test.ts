import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isFlushStale,
  startFlushProgress,
  patchFlushProgress,
  getFlushProgress,
  finishFlushProgress,
} from "./flush-progress.ts";

test("flush progress lifecycle: start → patch → finish", () => {
  startFlushProgress("user-1", 12);
  const mid = getFlushProgress("user-1");
  assert.ok(mid);
  assert.equal(mid.total, 12);
  assert.equal(mid.done, 0);
  assert.equal(mid.phase, "running");

  patchFlushProgress("user-1", {
    done: 5,
    ok: 4,
    failed: 1,
    currentPlatform: "anilist",
  });
  const after = getFlushProgress("user-1");
  assert.ok(after);
  assert.equal(after.done, 5);
  assert.equal(after.ok, 4);
  assert.equal(after.currentPlatform, "anilist");

  finishFlushProgress("user-1");
  assert.equal(getFlushProgress("user-1")?.phase, "done");

  // Patches without a started run are no-ops (never throw).
  patchFlushProgress("user-nobody", { done: 1 });
  assert.equal(getFlushProgress("user-nobody"), null);
});

test("isFlushStale: null, old, and fresh runs", () => {
  startFlushProgress("user-2", 3);
  patchFlushProgress("user-2", {}); // stamps updatedAt = now
  const p = getFlushProgress("user-2");
  assert.ok(p);
  assert.equal(isFlushStale(p, p.updatedAt + 1_000), false);
  assert.equal(isFlushStale(p, p.updatedAt + 30_001), true);
  assert.equal(isFlushStale(null, 0), true);
});
