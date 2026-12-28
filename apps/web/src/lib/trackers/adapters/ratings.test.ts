// apps/web/src/lib/trackers/adapters/ratings.test.ts
//
// Unit tests for the rating push-out helpers added to the two adapters that
// previously dropped `set.score` on the floor (MangaUpdates + Simkl). These
// pin the conversion rules (canonical 0–10 → provider scale, clear-vs-set
// threshold, wire body shapes) without any network or credential work. Run
// via `pnpm --filter web test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { muRatingAction, muRatingValue } from "./mangaupdates";
import {
  buildSimklRatingBody,
  buildSimklRatingRemoveBody,
  simklRatingValue,
} from "./simkl";

// ── MangaUpdates ──────────────────────────────────────────────────────────

test("muRatingAction: positive scores set, zero clears, undefined is a no-op", () => {
  assert.equal(muRatingAction(8.6), "set");
  assert.equal(muRatingAction(1), "set");
  assert.equal(muRatingAction(0), "clear");
  assert.equal(muRatingAction(undefined), null);
});

test("muRatingAction: a score that rounds to 0 reads as unrated, not a forced 1", () => {
  // MU ratings are whole numbers 1–10 — 0.4 would round to 0, and forcing
  // that up to a 1 would invent a rating the user never gave.
  assert.equal(muRatingAction(0.4), "clear");
  assert.equal(muRatingAction(0.6), "set");
});

test("muRatingValue: rounds and clamps into MU's 1–10 int scale", () => {
  assert.equal(muRatingValue(8.6), 9);
  assert.equal(muRatingValue(7.4), 7);
  assert.equal(muRatingValue(10), 10);
  assert.equal(muRatingValue(1), 1);
  // Defensive clamp — upstream validation caps canonical scores at 0–10,
  // but the helper never emits an out-of-range value regardless.
  assert.equal(muRatingValue(12), 10);
  assert.equal(muRatingValue(0.6), 1);
});

// ── Simkl ─────────────────────────────────────────────────────────────────

test("simklRatingValue: rounds and clamps into Simkl's 1–10 int scale", () => {
  assert.equal(simklRatingValue(8.6), 9);
  assert.equal(simklRatingValue(9.9), 10);
  assert.equal(simklRatingValue(1), 1);
  // Simkl silently DROPS out-of-range ratings into not_found[] while still
  // answering 201 — the clamp exists so out-of-range values never leave.
  assert.equal(simklRatingValue(11), 10);
  assert.equal(simklRatingValue(0.6), 1);
});

test("buildSimklRatingBody: anime[] keyed, int rating, simkl id carried", () => {
  const body = buildSimklRatingBody(53536, 8.3) as {
    anime: Array<{ rating: number; ids: { simkl: number } }>;
  };
  assert.deepEqual(body, {
    anime: [{ rating: 8, ids: { simkl: 53536 } }],
  });
});

test("buildSimklRatingRemoveBody: same shape minus the rating field", () => {
  const body = buildSimklRatingRemoveBody(53536) as {
    anime: Array<{ ids: { simkl: number }; rating?: number }>;
  };
  assert.deepEqual(body, { anime: [{ ids: { simkl: 53536 } }] });
  assert.equal(body.anime[0].rating, undefined);
});
