import { test } from "node:test";
import assert from "node:assert/strict";
import { isMalTokenExpired } from "./mal-refresh.ts";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const MIN = 60_000;

test("missing expiry counts as expired (rotate, never trust forever)", () => {
  assert.equal(isMalTokenExpired(null, NOW), true);
  assert.equal(isMalTokenExpired(undefined, NOW), true);
});

test("future expiry is fresh; past expiry is not", () => {
  assert.equal(isMalTokenExpired(new Date(NOW + 60 * MIN), NOW), false);
  assert.equal(isMalTokenExpired(new Date(NOW - 1), NOW), true);
});

test("5-minute buffer absorbs check-to-use delay", () => {
  // 4 minutes left → inside the buffer → treat as expired.
  assert.equal(isMalTokenExpired(new Date(NOW + 4 * MIN), NOW), true);
  // 6 minutes left → outside the buffer → still fresh.
  assert.equal(isMalTokenExpired(new Date(NOW + 6 * MIN), NOW), false);
});
