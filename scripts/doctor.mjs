#!/usr/bin/env node
// scripts/doctor.mjs — preflight health check for Otaku Sync (run: pnpm preflight).
//
// Catches the problems that most often waste a first setup hour:
//   • broken pnpm installations (e.g. the corrupted standalone shim that
//     fails with `pnpm: 1: This: not found` / exit 127 inside turbo tasks)
//   • wrong/missing environment variables (with the exact fix)
//   • Prisma client never generated (the historical MODULE_NOT_FOUND bug)
//   • README commands that don't exist as scripts (checkDocumentedScripts
//     guard, methodology adopted from voix-erp)
//   • Node version below the supported floor
// Exits non-zero when something must be fixed; prints guidance either way.
// Uses only Node built-ins — no dependencies.
//
// Flags:
//   --ci   skip env-var checks (CI has no .env secrets for this repo)
//   --fix  auto-repair what is safe to repair: create apps/web/.env.local
//          from the example when missing, and run `pnpm db:generate` when
//          the generated Prisma client is absent. Values inside an existing
//          .env are NEVER rewritten — bad values are still reported.

import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skipEnv = process.argv.includes("--ci");
const fixMode = process.argv.includes("--fix");
const issues = [];
const warnings = [];
// What --fix repaired this run (printed in the report).
const fixed = [];

// ── 1. Node version ─────────────────────────────────────────────────────
const major = Number(process.versions.node.split(".")[0]);
if (Number.isNaN(major) || major < 18) {
  issues.push(
    `Node ${process.versions.node} is too old — Otaku Sync needs >= 18 (Next 16 prefers >= 20).`,
  );
}

// ── 2. pnpm installation health ─────────────────────────────────────────
// Turbo delegates every task to `pnpm`, so a broken shim surfaces as
// `.../pnpm: 1: This: not found` with exit 127 (seen on Ubuntu when the
// standalone install's store link is corrupted).
const pnpmCheck = spawnSync("pnpm", ["--version"], { encoding: "utf8" });
if (pnpmCheck.error || pnpmCheck.status !== 0) {
  const detail = pnpmCheck.error
    ? pnpmCheck.error.message
    : (pnpmCheck.stderr || pnpmCheck.stdout || `exit ${pnpmCheck.status}`).trim();
  issues.push(
    "pnpm is broken or missing (" +
      detail.split("\n")[0] +
      "). Fix (standalone install): rm -rf ~/.local/share/pnpm/bin/pnpm " +
      "&& curl -fsSL https://get.pnpm.io/install.sh | sh -   — or, with corepack: " +
      "corepack enable && corepack prepare pnpm@9.0.0 --activate",
  );
} else if (pnpmCheck.stdout.trim() !== "9.0.0") {
  warnings.push(
    `pnpm ${pnpmCheck.stdout.trim()} on PATH — repo pins pnpm@9.0.0 via packageManager (corepack prepare pnpm@9.0.0 --activate recommended).`,
  );
}

// ── 3. Environment variables ────────────────────────────────────────────
if (!skipEnv) {
  // Find the first .env file that exists (web app loads .env.local first).
  const envCandidates = [
    path.join(root, "apps/web/.env.local"),
    path.join(root, "apps/web/.env"),
    path.join(root, ".env.local"),
    path.join(root, ".env"),
  ];
  // `let`: --fix may seed this from the example template below.
  let envPath = envCandidates.find((p) => existsSync(p));

  if (!envPath) {
    const example = path.join(root, "apps/web/.env.example");
    const target = path.join(root, "apps/web/.env.local");
    if (fixMode && existsSync(example)) {
      // Safe repair: seed .env.local from the committed template (values
      // still need filling in, but the file now exists for Next to load).
      copyFileSync(example, target);
      fixed.push("created apps/web/.env.local from .env.example");
      envPath = target;
    } else {
      issues.push(
        "No .env file found. Fix: cp apps/web/.env.example apps/web/.env.local, then fill in values" +
          (fixMode ? "" : " — or re-run with --fix to auto-copy the template."),
      );
    }
  }
  if (envPath) {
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
      ["AUTH_URL", "NextAuth canonical origin — REQUIRED on Vercel (e.g. https://osw.hizakilabs.com); local dev works without it"],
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

    // NEXT_PUBLIC_APP_URL must be a parseable absolute URL — show the
    // offending value so the fix is obvious (a bare hostname without a
    // scheme is the usual culprit, e.g. "osw.hizakilabs.com").
    if (env.NEXT_PUBLIC_APP_URL) {
      try {
        new URL(env.NEXT_PUBLIC_APP_URL);
      } catch {
        issues.push(
          `NEXT_PUBLIC_APP_URL is not a valid absolute URL (got "${env.NEXT_PUBLIC_APP_URL}") — ` +
            "it must include the scheme, e.g. http://localhost:3000 or https://osw.hizakilabs.com.",
        );
      }
    }
  }
}

// ── 4. Prisma generated client ──────────────────────────────────────────
const generatedClient = path.join(
  root,
  "packages/db/src/generated/prisma/client.ts",
);
if (!existsSync(generatedClient)) {
  if (fixMode) {
    // Safe repair: regenerate through turbo (same command a human would
    // run). Failure keeps the original issue so the report stays honest.
    const gen = spawnSync("pnpm", ["db:generate"], {
      cwd: root,
      encoding: "utf8",
      shell: process.platform === "win32",
    });
    if (gen.status === 0 && existsSync(generatedClient)) {
      fixed.push("generated the Prisma client (pnpm db:generate)");
    } else {
      issues.push(
        "Prisma client not generated and `pnpm db:generate` failed (" +
          (gen.stderr || gen.error?.message || `exit ${gen.status}`)
            .split("\n")[0] +
          "). Fix: pnpm db:generate",
      );
    }
  } else {
    issues.push(
      "Prisma client not generated (packages/db/src/generated missing). Fix: pnpm db:generate" +
        " — or re-run with pnpm preflight --fix to auto-run it.",
    );
  }
}

// ── 5. Workspace install ────────────────────────────────────────────────
if (!existsSync(path.join(root, "node_modules"))) {
  issues.push("Dependencies not installed. Fix: pnpm install");
}

// ── 6. README commands exist as scripts ─────────────────────────────────
// checkDocumentedScripts guard (voix-erp): every `pnpm <cmd>` mentioned in
// the README must resolve to a real script or a pnpm builtin — docs that
// drift from reality waste the next person's hour.
try {
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  const rootPkg = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  );
  const rootScripts = new Set(Object.keys(rootPkg.scripts || {}));
  // Commands that are pnpm itself (or documented one-offs), not scripts.
  const builtins = new Set([
    "install",
    "i",
    "add",
    "remove",
    "exec",
    "dlx",
    "run",
    "test",
    "filter",
    "why",
    "licenses",
    "audit",
    "outdated",
    "update",
    "publish",
    "pack",
  ]);
  // Workspace script names that live in packages (checked against all pkgs).
  const workspaceScripts = new Set();
  for (const dir of ["apps/web", "apps/docs", "packages/db", "packages/sync-core"]) {
    try {
      const pkg = JSON.parse(
        readFileSync(path.join(root, dir, "package.json"), "utf8"),
      );
      for (const name of Object.keys(pkg.scripts || {})) {
        workspaceScripts.add(name);
      }
    } catch {
      // package may not exist in lean checkouts — ignore
    }
  }

  const mentioned = new Set(
    [...readme.matchAll(/`pnpm ([a-z][a-z0-9:-]*)/g)].map((m) => m[1]),
  );
  for (const cmd of mentioned) {
    if (
      !rootScripts.has(cmd) &&
      !workspaceScripts.has(cmd) &&
      !builtins.has(cmd)
    ) {
      warnings.push(
        `README mentions \`pnpm ${cmd}\` but no script with that name exists — docs drift (checkDocumentedScripts).`,
      );
    }
  }
} catch {
  // README missing — reported by other means; don't double-fail here.
}

// ── Report ──────────────────────────────────────────────────────────────
console.log("\n🩺 Otaku Sync preflight\n");

if (fixed.length > 0) {
  console.log("Auto-fixed (--fix):");
  for (const f of fixed) console.log(`  ✓  ${f}`);
  console.log("");
}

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
  `  ✓ Toolchain OK (pnpm ${pnpmCheck.stdout?.trim() ?? "?"}), Prisma client present, Node ${process.versions.node}${skipEnv ? ", env checks skipped (--ci)" : ""}.\n`,
);
console.log("Next: pnpm dev\n");
