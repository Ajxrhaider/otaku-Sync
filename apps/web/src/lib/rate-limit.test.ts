// apps/web/src/lib/rate-limit.test.ts
//
// Unit tests for the fixed-window rate limiter and client-IP helper.
// Run via `pnpm --filter web test` (tsx --test → node:test runner).
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientIp, rateLimit } from "./rate-limit";

// Unique key prefixes keep tests independent — the limiter's store is
// module-global (shared across tests in the same process).
let seq = 0;
const uniqueKey = () => `test:${process.pid}:${++seq}`;

test("allows requests up to the limit, then blocks", () => {
  const key = uniqueKey();
  for (let i = 0; i < 3; i++) {
    const res = rateLimit(key, 3, 60_000);
    assert.equal(res.allowed, true, `request ${i + 1} should pass`);
  }
  const blocked = rateLimit(key, 3, 60_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1, "retry-after must be ≥ 1s");
  assert.equal(blocked.remaining, 0);
});

test("keys are independent — one exhausted key doesn't block another", () => {
  const a = uniqueKey();
  const b = uniqueKey();
  rateLimit(a, 1, 60_000);
  assert.equal(rateLimit(a, 1, 60_000).allowed, false);
  assert.equal(rateLimit(b, 1, 60_000).allowed, true);
});

test("window expires and the bucket resets", async () => {
  const key = uniqueKey();
  assert.equal(rateLimit(key, 1, 40).allowed, true);
  assert.equal(rateLimit(key, 1, 40).allowed, false);
  await new Promise((r) => setTimeout(r, 60)); // > windowMs
  assert.equal(rateLimit(key, 1, 40).allowed, true, "window should reset");
});

test("remaining counts down inside the window", () => {
  const key = uniqueKey();
  assert.equal(rateLimit(key, 5, 60_000).remaining, 4);
  assert.equal(rateLimit(key, 5, 60_000).remaining, 3);
});

test("clientIp prefers x-forwarded-for, then x-real-ip, then unknown", () => {
  const withFwd = new Headers({
    "x-forwarded-for": "203.0.113.7, 10.0.0.1",
    "x-real-ip": "10.0.0.1",
  });
  assert.equal(clientIp(withFwd), "203.0.113.7", "first XFF hop wins");

  const withReal = new Headers({ "x-real-ip": "198.51.100.2" });
  assert.equal(clientIp(withReal), "198.51.100.2");

  assert.equal(clientIp(new Headers()), "unknown");
});
