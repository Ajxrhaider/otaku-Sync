// packages/sync-core/src/schema.test.ts
//
// Unit tests for the progress-mutation schema (zod): accepts valid
// mutations, rejects malformed ones, and normalizes edge inputs before
// they reach the sync queue. node:test runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMutation, progressMutationSchema } from "./schema.ts";

const valid = {
  id: "q1",
  platform: "myanimelist",
  externalId: "55",
  kind: "anime",
  surface: "mobile",
  updatedAt: "2026-12-18T10:30:00+01:00",
  set: { episode: 12, status: "watching" },
};

test("accepts a valid mutation (including offset timestamps)", () => {
  const parsed = parseMutation(valid);
  assert.equal(parsed.platform, "myanimelist");
  assert.equal(parsed.set.episode, 12);
});

test("rejects unknown platforms", () => {
  assert.throws(() => parseMutation({ ...valid, platform: "crunchyroll" }));
});

test("rejects unknown surfaces and kinds", () => {
  assert.throws(() => parseMutation({ ...valid, surface: "watch" }));
  assert.throws(() => parseMutation({ ...valid, kind: "novel" }));
});

test("rejects an empty set — a mutation must change something", () => {
  assert.throws(() => parseMutation({ ...valid, set: {} }));
});

test("rejects unparseable timestamps", () => {
  assert.throws(() => parseMutation({ ...valid, updatedAt: "yesterday-ish" }));
});

test("rejects non-integer / negative counters", () => {
  assert.throws(() => parseMutation({ ...valid, set: { episode: 3.5 } }));
  assert.throws(() => parseMutation({ ...valid, set: { chapter: -1 } }));
});

test("rejects unknown watch statuses", () => {
  assert.throws(() => parseMutation({ ...valid, set: { status: "binging" } }));
});

test("rejects missing required fields", () => {
  const { id: _id, ...withoutId } = valid;
  assert.throws(() => parseMutation(withoutId));
});

test("schema result is a plain object usable by resolveConflicts", () => {
  const parsed = progressMutationSchema.parse(valid);
  assert.equal(typeof parsed, "object");
  assert.equal(parsed.surface, "mobile");
});
