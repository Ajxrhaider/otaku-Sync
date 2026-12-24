// apps/web/src/lib/library/schema-errors.test.ts
//
// Stale-schema detection must fire ONLY for client/database schema
// disagreement — a genuine outage must never be told to run db:push.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isStaleSchemaError, STALE_SCHEMA_HINT } from "./schema-errors.ts";

test("stale client: PrismaClientValidationError + Unknown argument", () => {
  const err = new Error(
    "Invalid `prisma.libraryEntry.create()` invocation: Unknown argument `isAdult`.",
  );
  err.name = "PrismaClientValidationError";
  assert.equal(isStaleSchemaError(err), true);
});

test("stale database: P2022 column does not exist", () => {
  const err = Object.assign(new Error("Column `isAdult` does not exist"), {
    code: "P2022",
  });
  assert.equal(isStaleSchemaError(err), true);
});

test("message-only column-missing phrasing is recognized", () => {
  const err = new Error(
    'The column "isAdult" does not exist in the current database.',
  );
  assert.equal(isStaleSchemaError(err), true);
});

test("genuine outages are NOT misdiagnosed as stale schema", () => {
  const dns = new TypeError("fetch failed");
  (dns as { cause?: unknown }).cause = { code: "EAI_AGAIN" };
  assert.equal(isStaleSchemaError(dns), false);

  const conn = new Error("Can't reach database server at `ep-x:5432`");
  assert.equal(isStaleSchemaError(conn), false);

  const validation = new Error("Unique constraint failed on matchKey");
  validation.name = "PrismaClientKnownRequestError";
  assert.equal(isStaleSchemaError(validation), false);

  assert.equal(isStaleSchemaError(null), false);
  assert.equal(isStaleSchemaError("boom"), false);
});

test("hint names both required steps", () => {
  assert.match(STALE_SCHEMA_HINT, /pnpm db:push/);
  assert.match(STALE_SCHEMA_HINT, /restart/);
});
