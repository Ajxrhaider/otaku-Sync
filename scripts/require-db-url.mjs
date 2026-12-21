#!/usr/bin/env node
// scripts/require-db-url.mjs — friendly guard in front of `prisma db push`.
//
// Prisma 7 reads `datasource.url` from packages/db/prisma.config.ts, which
// only includes the property when DATABASE_URL is actually set. When the
// variable is missing, the CLI fails with a cryptic
//   "The datasource.url property is required in your Prisma config file"
// that doesn't say WHERE the value belongs or how to obtain one. This
// guard runs first, loads the same env files as prisma.config.ts (root
// order: packages/db/.env → apps/web/.env.local → apps/web/.env, never
// overwriting an already-set variable), and fails with actionable steps.
//
// No dependencies on purpose: it must work before `pnpm install` has
// finished linking workspace packages, so it parses KEY=VALUE lines itself
// instead of importing dotenv (which is only a packages/db devDependency).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Load the first env file that provides DATABASE_URL (mirrors the dotenv
// chain in packages/db/prisma.config.ts — keep the two in sync).
const CANDIDATES = [
  path.join(ROOT, "packages/db/.env"),
  path.join(ROOT, "apps/web/.env.local"),
  path.join(ROOT, "apps/web/.env"),
];

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return;
  for (const file of CANDIDATES) {
    if (process.env.DATABASE_URL) break;
    let raw;
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch {
      continue; // missing file is fine — try the next location
    }
    for (const line of raw.split("\n")) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const [, key, value] = match;
      if (key !== "DATABASE_URL" || process.env.DATABASE_URL) continue;
      // Strip optional surrounding quotes the way dotenv does.
      const unquoted = value.replace(/^["']|["']$/g, "").trim();
      if (unquoted) process.env.DATABASE_URL = unquoted;
    }
  }
}

loadDatabaseUrl();

if (!process.env.DATABASE_URL) {
  console.error(`
✗ DATABASE_URL is not set — \`prisma db push\` has nowhere to connect.

  Fix (pick one):
    1. Paste your Postgres connection string into apps/web/.env.local:
         DATABASE_URL="postgresql://user:pass@host/db?sslmode=require"
       Neon:     https://console.neon.tech → your project → Connection
                 Details → pooled URI (copy the postgresql://… value)
       Supabase: your project → Connect → Connection string
                 (older dashboards: Project Settings → Database →
                 Connection URI)
    2. Run \`pnpm preflight\` — it lists every missing key with hints.

  Then re-run:  pnpm --filter @otaku-sync/db push
`);
  process.exit(1);
}

// URL present — hand off to the real Prisma CLI (its own dotenv/config
// loading will see the variable we just resolved).
process.exit(0);
