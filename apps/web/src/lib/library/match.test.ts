// apps/web/src/lib/library/match.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchKeyFor, normalizeTitle } from "./match.ts";

test("normalizeTitle: case, punctuation, spacing, diacritics", () => {
  assert.equal(
    normalizeTitle("  Frieren: Beyond Journey's End  "),
    "frieren beyond journey s end",
  );
  assert.equal(normalizeTitle("STEINS;GATE"), "steins gate");
  assert.equal(
    normalizeTitle("JoJo’s Bizarre Adventure"),
    "jojo s bizarre adventure",
  );
  assert.equal(
    normalizeTitle("Natsume's Book of Friends"),
    "natsume s book of friends",
  );
});

test("same title from different sources normalizes identically", () => {
  assert.equal(
    normalizeTitle("Attack on Titan"),
    normalizeTitle("attack on titan!!"),
  );
});

test("mapping id wins over title", () => {
  assert.equal(matchKeyFor("ckmap123", "Anything"), "mapping:ckmap123");
});

test("no mapping → normalized title key", () => {
  assert.equal(matchKeyFor(null, "Frieren"), "title:frieren");
  assert.equal(matchKeyFor(undefined, "Frieren"), "title:frieren");
});
