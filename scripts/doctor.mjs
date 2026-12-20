#!/usr/bin/env node
// scripts/doctor.mjs — preflight health check for Otaku Sync (run: pnpm preflight).
// (Named "preflight" because `pnpm doctor` collides with pnpm's own builtin.)
//
// Catches the problems that most often waste a first setup hour:
//   • wrong/missing environment variables (with the exact fix)
//   • Prisma client never generated (the historical MODULE_NOT_FOUND bug)
//   • Node version below the supported floor
// Exits non-zero when something must be fixed; prints guidance either way.
// Uses only Node built-ins — no dependencies.

import { existsSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const issues = [];
const warnings = [];

// ── 1. Node version ─────────────────────────────────────────────────────
const major = Number(process.versions.node.split(".")[0]);
if (Number.isNaN(major) || major < 18) {
  issues.push(
    `Node ${process.versions.node} is too old — Otaku Sync needs >= 18 (Next 16 prefers >= 20).`,
  );
}

// ── 2. Environment variables ────────────────────────────────────────────
// Find the first .env file that exists (web app loads .env.local first).
const envCandidates = [
  path.join(root, "apps/web/.env.local"),
  path.join(root, "apps/web/.env"),
  path.join(root, ".env.local"),
  path.join(root, ".env"),
];
const envPath = envCandidates.find((p) => existsSync(p));

if (!envPath) {
  issues.push(
    "No .env file found. Fix: cp apps/web/.env.example apps/web/.env.local, then fill in values.",
  );
} else {
  // Minimal KEY=VALUE parser (good enough for preflight; does not handle
  // multi-line values, which this project does not use).
  const env = {};
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }

  const required = [
    ["AUTH_SECRET", "session signing — generate: openssl rand -base64 32"],
    ["DATABASE_URL", "Postgres connection string (Neon or local)"],
    ["NEXT_PUBLIC_APP_URL", "public origin, e.g. http://localhost:3000"],
  ];
  const optional = [
    ["AUTH_GOOGLE_ID", "Google sign-in"],
    ["AUTH_GOOGLE_SECRET", "Google sign-in"],
    ["ANILIST_CLIENT_ID", "AniList connect flow"],
    ["ANILIST_CLIENT_SECRET", "AniList connect flow"],
    ["MAL_CLIENT_ID", "MyAnimeList connect flow"],
    ["MAL_CLIENT_SECRET", "MyAnimeList connect flow"],
    ["MAL_REDIRECT_URI", "MyAnimeList connect flow"],
  ];

  for (const [key, why] of required) {
    if (!env[key]) issues.push(`Missing ${key} (${why}).`);
  }
  for (const [key, why] of optional) {
    if (!env[key]) warnings.push(`${key} not set — ${why} will be disabled.`);
  }

  // AUTH_SECRET must look like real entropy, not a placeholder.
  if (env.AUTH_SECRET && env.AUTH_SECRET.length < 16) {
    issues.push("AUTH_SECRET is too short — use: openssl rand -base64 32");
  }

  // NEXT_PUBLIC_APP_URL should be a parseable absolute URL.
  if (env.NEXT_PUBLIC_APP_URL) {
    try {
      new URL(env.NEXT_PUBLIC_APP_URL);
    } catch {
      issues.push("NEXT_PUBLIC_APP_URL is not a valid absolute URL.");
    }
  }
}

// ── 3. Prisma generated client ──────────────────────────────────────────
const generatedClient = path.join(
  root,
  "packages/db/src/generated/prisma/client.ts",
);
if (!existsSync(generatedClient)) {
  issues.push(
    "Prisma client not generated (packages/db/src/generated missing). Fix: pnpm db:generate",
  );
}

// ── 4. Workspace install ────────────────────────────────────────────────
if (!existsSync(path.join(root, "node_modules"))) {
  issues.push("Dependencies not installed. Fix: pnpm install");
}

// ── Report ──────────────────────────────────────────────────────────────
console.log("\n🩺 Otaku Sync doctor\n");

if (warnings.length > 0) {
  console.log("Warnings:");
  for (const w of warnings) console.log(`  ⚠  ${w}`);
  console.log("");
}

if (issues.length > 0) {
  console.log("Problems found:");
  for (const i of issues) console.log(`  ✗  ${i}`);
  console.log("\nFix the items above, then re-run: pnpm preflight\n");
  process.exit(1);
}

console.log(
  `  ✓ Environment OK (${envPath ? path.relative(root, envPath) : "defaults"}), Prisma client present, Node ${process.versions.node}.\n`,
);
console.log("Next: pnpm dev\n");
