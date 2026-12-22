// apps/web/src/lib/auth-tables.ts
//
// Do the Auth.js tables exist in THIS deployment's database? The single
// source of truth for the sign-in-failure journey: /status renders it,
// /api/health reports it, and /auth/error (the page Auth.js redirects to
// on AdapterError) shows it next to the fix.
//
// Why a dedicated check: "DATABASE_URL is set" (lib/setup-status.ts) says
// nothing about `prisma db push` having run. When it hasn't, the FIRST
// sign-in dies with `relation "users" does not exist` and NextAuth shows
// a bare "Server error — problem with the server configuration" — the
// user has no way to know the fix is one command away.
//
// Booleans and table NAMES only — never values, never the URL. Results
// are cached briefly so a burst of probes (health monitors + page loads)
// costs one query. Never throws: an unreachable database is reported as
// `unreachable` and the callers degrade.
import { prisma } from "@otaku-sync/db";

/** Tables @auth/pg-adapter queries with raw lowercase SQL. */
export const AUTH_TABLES = [
  "users",
  "accounts",
  "sessions",
  "verification_token",
] as const;

export type AuthTablesState = {
  /** True only when every auth table is present in schema `public`. */
  ok: boolean;
  /** Names of the auth tables that do not exist (empty when ok). */
  missing: readonly string[];
  /** True when the database itself could not be queried (down/timeout). */
  unreachable: boolean;
  /**
   * Secret-free failure text for `unreachable` — Prisma/pg messages name
   * the host and port ("Can't reach database server at db.x:5432",
   * "password authentication failed for user …") but never the password,
   * which is exactly what an operator needs to fix DATABASE_URL.
   */
  reason?: string;
};

/**
 * Short, single-line, secret-free description of a probe failure.
 * Shared with lib/status-probe so every DB surface reports failures the
 * same way. Collapses whitespace and caps length — these strings end up
 * in boot logs and on-screen banners.
 */
export function shortReason(err: unknown): string | undefined {
  if (!(err instanceof Error) || !err.message) return undefined;
  return err.message.replace(/\s+/g, " ").trim().slice(0, 180);
}

const UNREACHABLE: AuthTablesState = {
  ok: false,
  missing: [],
  unreachable: true,
};

// 15 s module-level cache (same window as env-scan's credential sweep).
// Null = not probed yet; the raw query is safe to run per request, so a
// failed probe is simply not cached.
let cached: AuthTablesState | null = null;
let cachedAt = 0;
const TTL_MS = 15_000;

export async function checkAuthTables(): Promise<AuthTablesState> {
  const now = Date.now();
  if (cached && now - cachedAt < TTL_MS) return cached;

  try {
    const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename IN ('users', 'accounts', 'sessions', 'verification_token')
    `;
    const found = new Set(rows.map((r) => r.tablename));
    const missing = AUTH_TABLES.filter((t) => !found.has(t));
    const state: AuthTablesState = {
      ok: missing.length === 0,
      missing,
      unreachable: false,
    };
    cached = state;
    cachedAt = now;
    return state;
  } catch (err) {
    // Database down — don't cache (it may come back within the TTL).
    // Keep the driver's own message: it names the failing host:port.
    return { ...UNREACHABLE, reason: shortReason(err) };
  }
}
