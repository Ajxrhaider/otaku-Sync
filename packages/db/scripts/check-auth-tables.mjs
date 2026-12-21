#!/usr/bin/env node
// packages/db/scripts/check-auth-tables.mjs — do the Auth.js tables exist?
//
// Why: `prisma db push` is a manual, one-time step, and nothing checks it
// happened until the FIRST sign-in dies with
//   [auth][cause]: error: relation "users" does not exist
// (AdapterError → /api/auth/error?error=Configuration → Next's generic
// "Server error" screen). scripts/doctor.mjs (pnpm preflight) knows only
// that DATABASE_URL is *set*, not that the database behind it has the
// lowercase tables @auth/pg-adapter queries (users, accounts, sessions,
// verification_token) or the raw-SQL tracker_credentials table.
//
// This script closes that gap. It prints ONE line of JSON and exits:
//   0 → all auth tables present
//   1 → one or more tables missing (missing[] lists them)
//   2 → cannot answer (no DATABASE_URL / connection failed; error says why)
// It also reports legacy PascalCase names ("User", …) separately: those
// are what `prisma db push` creates WITHOUT the schema's @@map clauses —
// seeing them means the push ran against an older schema and must be
// re-run to rename the tables.
//
// DATABASE_URL is resolved with the same chain as prisma.config.ts and
// scripts/require-db-url.mjs (packages/db/.env → apps/web/.env.local →
// apps/web/.env, never overwriting an already-set variable) so this check
// always looks at the SAME database the app and `pnpm db:push` use.
// Values are never printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// This script lives at packages/db/scripts — three levels below the repo
// root (scripts → db → packages → root). Two levels would land on
// packages/ and every candidate path would silently miss.
const ROOT = path.resolve(HERE, "..", "..", "..");

const AUTH_TABLES = [
  "users",
  "accounts",
  "sessions",
  "verification_token",
];
const RAW_TABLES = ["tracker_credentials"];
const LEGACY_PASCAL = ["User", "Account", "Session", "VerificationToken"];

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const candidates = [
    path.join(ROOT, "packages/db/.env"),
    path.join(ROOT, "apps/web/.env.local"),
    path.join(ROOT, "apps/web/.env"),
  ];
  for (const file of candidates) {
    let raw;
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m || m[1] !== "DATABASE_URL") continue;
      // Same normalization as the app's parsers: straighten curly quotes,
      // keep only the content between a leading quote and its match so
      // `DATABASE_URL="postgres://…" # comment` yields the bare URL.
      let v = m[2].trim();
      v = v.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
      const q = v[0];
      if (q === '"' || q === "'") {
        const end = v.indexOf(q, 1);
        v = end === -1 ? v.slice(1) : v.slice(1, end);
      }
      v = v.trim();
      if (v) return v;
    }
  }
  return null;
}

const fail = (error) => {
  console.log(JSON.stringify({ ok: false, error }));
  process.exit(2);
};

const url = loadDatabaseUrl();
if (!url) fail("DATABASE_URL is not set");

let Pool;
try {
  // pg is a dependency of @otaku-sync/db; createRequire resolves it from
  // this script's own package so the check works before a root install.
  // CJS interop: pg exports Pool as a NAMED property (module.exports.Pool);
  // only some bundler interop shapes put it under .default.
  const pg = createRequire(import.meta.url)("pg");
  Pool = pg.Pool || (pg.default && pg.default.Pool);
  if (typeof Pool !== "function") throw new Error("pg.Pool export not found");
} catch (err) {
  fail(`pg module unavailable: ${err.message}`);
}

let pool;
try {
  pool = new Pool({
    connectionString: url,
    connectionTimeoutMillis: 8000,
  });
  const wanted = [...AUTH_TABLES, ...RAW_TABLES, ...LEGACY_PASCAL];
  const res = await pool.query(
    `SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename = ANY($1)`,
    [wanted],
  );
  const found = new Set(res.rows.map((r) => r.tablename));
  const missingAuth = AUTH_TABLES.filter((t) => !found.has(t));
  const missingRaw = RAW_TABLES.filter((t) => !found.has(t));
  const legacy = LEGACY_PASCAL.filter((t) => found.has(t));
  const ok = missingAuth.length === 0;
  console.log(
    JSON.stringify({
      ok,
      missingAuth,
      missingRaw,
      legacy,
      // Legacy PascalCase rows while lowercase are absent = pushed with an
      // old schema (pre-@@map); re-running pnpm db:push renames them.
      legacyOnly: legacy.length > 0 && missingAuth.length > 0,
    }),
  );
  process.exit(ok ? 0 : 1);
} catch (err) {
  fail(`connection failed: ${err.message}`);
} finally {
  if (pool) await pool.end().catch(() => {});
}
