// apps/web/src/lib/status-probe.ts
//
// Database liveness probe for the public /status page. Lives OUTSIDE the
// page component on purpose: `performance.now()` is an impure call and
// React's compiler lint (react-hooks/purity) rejects impure functions in
// the render scope of a component — route handlers and plain lib modules
// are fair game. The probe mirrors GET /api/health's own check (trivial
// query, failures degrade instead of throwing).
import { prisma } from "@otaku-sync/db";
import { shortReason } from "./auth-tables";

export type DbProbe = {
  /** "up" when SELECT 1 answered, "down" otherwise. */
  database: "up" | "down";
  /** Round-trip latency in ms, or null when the probe failed. */
  latencyMs: number | null;
  /** Secret-free failure text when down (host:port, never the password). */
  reason?: string;
  /** Postgres database size in bytes; null when unknown/unsupported. */
  dbBytes: number | null;
};

export async function probeDatabase(): Promise<DbProbe> {
  try {
    const started = performance.now();
    await prisma.$queryRaw`SELECT 1`;
    const latencyMs = Math.round((performance.now() - started) * 10) / 10;
    // Best-effort size (answers "is the database storage full?").
    // Separate from the latency window; permissions/hosts without
    // pg_database_size just report null.
    let dbBytes: number | null = null;
    try {
      const rows = await prisma.$queryRaw<{ size: bigint }[]>`
        SELECT pg_database_size(current_database()) AS size
      `;
      dbBytes = Number(rows[0]?.size ?? 0);
    } catch {
      dbBytes = null;
    }
    return { database: "up", latencyMs, dbBytes };
  } catch (err) {
    return {
      database: "down",
      latencyMs: null,
      reason: shortReason(err),
      dbBytes: null,
    };
  }
}
