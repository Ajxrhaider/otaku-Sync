// apps/web/src/lib/auth-tables.test.ts
//
// shortReason is the ONE string shared by every database-failure surface
// ([boot], [auth][hint], /status badge, /auth/error box). These tests
// pin the behaviours that matter after a real outage produced a bare
// "Invalid `prisma.$queryRaw()` invocation:" with no detail:
//   * the cause chain / meta / AggregateError must be walked,
//   * the diagnostic fragment (host, TLS, password) must win over
//     Prisma's generic header and code frames,
//   * whitespace collapses and the 180-char cap holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shortReason } from "./auth-tables";

test("extracts the host from a full Prisma message with a code frame", () => {
  const err = new Error(
    "Invalid `prisma.syncActivity.create()` invocation in\n" +
      "/app/src/lib/sync-push.ts:113:33\n\n" +
      "  113   await prisma.syncActivity.create(\n" +
      "Can't reach database server at 127.0.0.1:5432",
  );
  assert.equal(
    shortReason(err),
    "Can't reach database server at 127.0.0.1:5432",
  );
});

test("recovers the cause when the top-level message is a bare header", () => {
  // The exact shape seen on a real Neon failure: Prisma renders only
  // "Invalid `prisma.$queryRaw()` invocation:" and the detail lives in
  // a plain-object cause (Neon/driver-adapter style).
  const inner = new Error("Can't reach database server at db.example:6543");
  const err = new Error("Invalid `prisma.$queryRaw()` invocation:");
  err.cause = { message: inner.message };
  assert.equal(
    shortReason(err),
    "Can't reach database server at db.example:6543",
  );
});

test("reads meta.driverAdapterError when cause is unhelpful", () => {
  const err = new Error("Invalid `prisma.$queryRaw()` invocation:");
  (err as unknown as { meta: object }).meta = {
    driverAdapterError: new Error(
      'password authentication failed for user "app"',
    ),
  };
  assert.equal(
    shortReason(err),
    'password authentication failed for user "app"',
  );
});

test("walks AggregateError.errors (dual-stack connect failures)", () => {
  const agg = new AggregateError(
    [
      new Error("connect ETIMEDOUT 2600:1f18::1:443"),
      new Error("connect ECONNREFUSED 127.0.0.1:5432"),
    ],
    "",
  );
  const err = new Error("Invalid `prisma.$queryRaw()` invocation:");
  err.cause = agg;
  assert.equal(shortReason(err), "connect ETIMEDOUT 2600:1f18::1:443");
});

test("returns undefined for non-errors and empty messages", () => {
  assert.equal(shortReason(undefined), undefined);
  assert.equal(shortReason(new Error("")), undefined);
  // A raw string throw is surfaced as-is (single-line, capped) — it is
  // exactly as safe as an Error message and often MORE informative.
  assert.equal(shortReason("boom"), "boom");
});

test("caps at 180 characters and stays single-line", () => {
  const err = new Error(`Can't reach database server at ${"x".repeat(400)}`);
  const reason = shortReason(err);
  assert.ok(reason !== undefined);
  assert.ok(reason.length <= 180, `length ${reason.length}`);
  assert.ok(!reason.includes("\n"));
});
