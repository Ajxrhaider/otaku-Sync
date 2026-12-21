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
};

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
  } catch {
    // Database down — don't cache (it may come back within the TTL).
    return UNREACHABLE;
  }
}
