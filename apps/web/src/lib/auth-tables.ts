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
 * Shared with lib/status-probe so every DB surface (boot log, auth
 * hint, /status badge, /auth/error box) reports failures the same way.
 *
 * Prisma's top-level message is NOT enough on every failure mode: a
 * driver-adapter error can render as the bare header
 * "Invalid `prisma.$queryRaw()` invocation:" with the real cause (TLS,
 * DNS, auth, a dual-stack AggregateError) buried in `cause`,
 * `meta.driverAdapterError` or `errors[]` — which left exactly that
 * useless bare header on a real Neon outage. This walks the whole
 * chain (same idea as auth.ts's rootCauseMessage), keeps the most
 * diagnostic fragment — the part starting at "Can't reach…",
 * "password…", "connect…", "certificate…" — collapses whitespace and
 * caps length. Driver messages name host/port, never the password.
 */
export function shortReason(err: unknown): string | undefined {
  // 1. Collect every message-like string in the error tree.
  const found: string[] = [];
  const walk = (v: unknown, depth: number): void => {
    if (depth > 6 || v == null) return;
    if (typeof v === "string") {
      if (v.trim()) found.push(v);
      return;
    }
    if (v instanceof Error) {
      if (v.message.trim()) found.push(v.message);
      // System errors often carry the diagnosis in `code` even when the
      // message is empty (a real Neon failure surfaced as a bare
      // "Invalid … invocation:" + an error with message "" and nothing
      // else — the code was the only surviving signal).
      const code = (v as { code?: unknown }).code;
      if (typeof code === "string" && code.trim()) found.push(code.trim());
      // Empty-message typed errors: the CLASS name is the best remaining
      // shape signal (AggregateError from dual-stack connects, TypeError).
      // Plain "Error" is skipped — it says nothing worth printing.
      if (!v.message.trim() && v.name && v.name !== "Error") {
        found.push(v.name);
      }
      // AggregateError (dual-stack connects, multi-attempt sockets).
      const nested = (v as { errors?: unknown }).errors;
      if (Array.isArray(nested)) for (const e of nested) walk(e, depth + 1);
      walk(v.cause, depth + 1);
      // PrismaClientKnownRequestError carries meta ON the Error itself
      // ({ driverAdapterError, modelName }) — without this the walk
      // missed the only place the real failure lived.
      walk((v as { meta?: unknown }).meta, depth + 1);
      return;
    }
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      // Prisma: { meta: { driverAdapterError }, cause } · Auth.js/Neon:
      // { err } wrappers and plain-object causes with only .message.
      for (const key of [
        "message",
        "msg",
        "err",
        "cause",
        "errors",
        "code",
        "driverAdapterError",
        "meta",
      ]) {
        if (key in o) walk(o[key], depth + 1);
      }
    }
  };
  walk(err, 0);

  // 2. Flatten: single-line, secret-free-shaped, de-duplicated.
  const seen = new Set<string>();
  const flat: string[] = [];
  for (const m of found) {
    const one = m.replace(/\s+/g, " ").trim();
    if (
      !one ||
      one.startsWith("Read more at https://errors.authjs.dev") ||
      seen.has(one)
    ) {
      continue;
    }
    seen.add(one);
    flat.push(one);
  }
  if (flat.length === 0) return undefined;

  // 3. Prefer the fragment that starts at the first diagnostic word, so
  //    Prisma's "Invalid … invocation:" header and code frames never
  //    bury the host/port/TLS fact an operator needs.
  const DIAGNOSTIC =
    /(can't reach|reach|connect|refused|timed? ?out|timeout|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|EHOSTUNREACH|getaddrinfo|password|authentication|ssl|tls|certificate|closed|terminated)/i;
  for (const m of flat) {
    const i = m.search(DIAGNOSTIC);
    if (i >= 0) return m.slice(i, i + 180);
  }
  // 4. Nothing diagnostic: drop Prisma's generic header if anything
  //    else exists (a bare `code` or the error class name beats it),
  //    else fall back to the first message.
  const better = flat.find((m) => !m.startsWith("Invalid `prisma."));
  return (better ?? flat[0]).slice(0, 180);
}

/**
 * Secret-free description of where the connection pool points, e.g.
 * `ep-…neon.tech:5432 db=neondb sslmode=require`. User, password and
 * the raw URL are never included — only hostname, port (explicit or
 * the pg default 5432), database name and sslmode, which are exactly
 * the fields an operator must compare when the server connects to a
 * different endpoint than `prisma db push` does (shell env vs file,
 * missing port, wrong sslmode). An unparseable URL reports THAT as the
 * target — a broken URL is itself the finding.
 */
export function databaseTarget(
  url: string | undefined = process.env.DATABASE_URL,
): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    const port = u.port || "5432"; // pg's default when the URL omits it
    const db = u.pathname.replace(/^\//, "");
    const ssl = u.searchParams.get("sslmode");
    return [
      `${u.hostname}:${port}`,
      db ? `db=${db}` : null,
      ssl ? `sslmode=${ssl}` : null,
    ]
      .filter(Boolean)
      .join(" ");
  } catch {
    return "unparseable DATABASE_URL";
  }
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
