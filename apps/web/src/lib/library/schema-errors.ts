// apps/web/src/lib/library/schema-errors.ts
//
// "Storage is down" and "your schema is stale" look identical at the
// Prisma level but need OPPOSITE actions: check connectivity/env vs
// run `pnpm db:push` (and restart so `prisma generate` reloads the
// client). Seen live after A0.0.45's isAdult column: an unmigrated
// database plus a hot-reloaded dev server (new code, old generated
// client) aborted a full import with "Library storage is not
// available yet" — a misleading message pointing at the wrong thing.
//
// Pure module — no Prisma import — so it is unit-testable.

export const STALE_SCHEMA_HINT =
  "Library schema is out of date — run `pnpm db:push`, then restart `pnpm dev` so prisma generate reloads the client.";

/**
 * True when the failure means "generated client and database disagree
 * on the schema", false for genuine storage/network outages.
 */
export function isStaleSchemaError(err: unknown): boolean {
  if (err === null || typeof err !== "object") return false;
  const e = err as { name?: string; code?: string; message?: string };
  // Column exists in the generated client but not in the database
  // (code is new, DB not pushed yet) → P2022.
  if (e.code === "P2022") return true;
  const msg = e.message ?? "";
  // Argument exists in code but not in the generated client (server
  // hot-reloaded new code while `prisma generate` never re-ran).
  if (
    e.name === "PrismaClientValidationError" &&
    /Unknown argument/.test(msg)
  ) {
    return true;
  }
  // Same condition phrased in the message by some Prisma versions.
  if (/The column .* does not exist/.test(msg)) return true;
  return false;
}
