// apps/web/src/lib/library/merge.test.ts
//
// The conflict policy: newest wins when timestamps say so; hierarchy breaks
// timestamp ties (and unknown-timestamp comparisons); unranked-vs-unranked
// escalates to the user; the canonical's own platform always re-adopts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveHierarchy } from "@otaku-sync/sync-core";
import {
  canonicalFrom,
  mergeSnapshot,
  type CanonicalRecord,
  type PlatformSnapshot,
} from "./merge.ts";

const MAL_FIRST = resolveHierarchy("anime"); // user default: MAL first

function snap(
  over: Partial<PlatformSnapshot> & { platform: string },
): PlatformSnapshot {
  return { status: "watching", episode: 1, ...over };
}

function canon(
  over: Partial<CanonicalRecord> & { platform: string },
): CanonicalRecord {
  return canonicalFrom({ status: "watching", episode: 5, ...over });
}

test("first snapshot is adopted", () => {
  const d = mergeSnapshot(null, snap({ platform: "anilist" }), MAL_FIRST);
  assert.deepEqual(d, { adopt: true, needsDecision: false });
});

test("the canonical's own platform re-adopting is never a conflict", () => {
  const current = canon({
    platform: "myanimelist",
    progressAt: "2026-12-01T00:00:00Z",
  });
  const d = mergeSnapshot(
    current,
    snap({ platform: "myanimelist", episode: 6, progressAt: null }),
    MAL_FIRST,
  );
  assert.deepEqual(d, { adopt: true, needsDecision: false });
});

test("clearly newer incoming wins regardless of hierarchy", () => {
  // simkl (least correct) has a NEWER update than mal (most correct)
  const current = canon({
    platform: "myanimelist",
    episode: 5,
    progressAt: "2026-12-01T00:00:00Z",
  });
  const incoming = snap({
    platform: "simkl",
    episode: 8,
    progressAt: "2026-12-02T00:00:00Z",
  });
  const d = mergeSnapshot(current, incoming, MAL_FIRST);
  assert.deepEqual(d, { adopt: true, needsDecision: false });
});

test("clearly older incoming loses regardless of hierarchy", () => {
  const current = canon({
    platform: "simkl",
    episode: 8,
    progressAt: "2026-12-02T00:00:00Z",
  });
  const incoming = snap({
    platform: "myanimelist",
    episode: 5,
    progressAt: "2026-12-01T00:00:00Z",
  });
  const d = mergeSnapshot(current, incoming, MAL_FIRST);
  assert.deepEqual(d, { adopt: false, needsDecision: false });
});

test("equal timestamps → hierarchy: MAL beats simkl", () => {
  const t = "2026-12-01T00:00:00Z";
  const current = canon({ platform: "simkl", episode: 8, progressAt: t });
  const incoming = snap({ platform: "myanimelist", episode: 5, progressAt: t });
  const d = mergeSnapshot(current, incoming, MAL_FIRST);
  assert.deepEqual(d, { adopt: true, needsDecision: false });
});

test("equal timestamps → hierarchy: simkl loses to mal (keep)", () => {
  const t = "2026-12-01T00:00:00Z";
  const current = canon({ platform: "myanimelist", episode: 5, progressAt: t });
  const incoming = snap({ platform: "simkl", episode: 8, progressAt: t });
  const d = mergeSnapshot(current, incoming, MAL_FIRST);
  assert.deepEqual(d, { adopt: false, needsDecision: false });
});

test("missing timestamps fall back to hierarchy (MAL-first default)", () => {
  const current = canon({ platform: "anilist", episode: 5, progressAt: null });
  const incoming = snap({
    platform: "myanimelist",
    episode: 3,
    progressAt: null,
  });
  const d = mergeSnapshot(current, incoming, MAL_FIRST);
  // MAL is rank 0 → wins the tie
  assert.deepEqual(d, { adopt: true, needsDecision: false });
});

test("timestamps within the tolerance window are a tie → hierarchy", () => {
  const current = canon({
    platform: "anilist",
    episode: 5,
    progressAt: "2026-12-01T00:00:00.000Z",
  });
  const incoming = snap({
    platform: "myanimelist",
    episode: 5,
    progressAt: "2026-12-01T00:00:00.500Z", // 500ms later — same moment
  });
  const d = mergeSnapshot(current, incoming, MAL_FIRST);
  assert.deepEqual(d, { adopt: true, needsDecision: false });
});

test("both platforms unranked → escalate (ask the user)", () => {
  const current = canon({ platform: "anidb", episode: 5, progressAt: null });
  const incoming = snap({
    platform: "anime-planet",
    episode: 7,
    progressAt: null,
  });
  const d = mergeSnapshot(current, incoming, MAL_FIRST);
  assert.deepEqual(d, { adopt: false, needsDecision: true });
});

test("entry custom hierarchy overrides the user order for the tiebreak", () => {
  // user says MAL first, but this entry says simkl is more correct
  const entryHierarchy = resolveHierarchy("anime", null, ["simkl"]);
  const t = "2026-12-01T00:00:00Z";
  const current = canon({ platform: "myanimelist", episode: 5, progressAt: t });
  const incoming = snap({ platform: "simkl", episode: 8, progressAt: t });
  const d = mergeSnapshot(current, incoming, entryHierarchy);
  assert.deepEqual(d, { adopt: true, needsDecision: false });
});
