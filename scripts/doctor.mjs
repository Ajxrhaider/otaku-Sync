#!/usr/bin/env node
// scripts/doctor.mjs — preflight health check for Otaku Sync (run: pnpm preflight).
//
// Catches the problems that most often waste a first setup hour:
//   • broken pnpm installations (e.g. the corrupted standalone shim that
//     fails with `pnpm: 1: This: not found` / exit 127 inside turbo tasks)
//   • wrong/missing environment variables (with the exact fix) — the
//     validation view MERGES every env source the app actually reads:
//     apps/web/.env* first (source of truth), then repo-root .env.local
//     and .env (picked up by next.config.ts since A0.0.15), so keys kept
//     at the repo root are validated instead of silently ignored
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

import { copyFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lookup } from "node:dns/promises";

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
// Every env file the web app can read, in PRECEDENCE ORDER (first
// non-empty value wins per key) — mirrors next.config.ts's root pickup:
// app-dir files are the source of truth, repo-root files are fallbacks,
// and within each directory .local variants beat plain variants (the
// order Next itself uses). Discovered dynamically so .env.development,
// .env.production, and friends are covered too. `.env.example` templates
// are excluded (empty values would otherwise shadow real keys).
function discoverEnvFiles(dir, prefix) {
  let entries = [];
  try {
    entries = readdirSync(dir).filter(
      (name) => name.startsWith(".env") && !name.includes("example"),
    );
  } catch {
    return [];
  }
  // First-wins ordering: .local (0) > named variants (1) > .env (2).
  const tier = (name) =>
    name.includes(".local") ? 0 : name === ".env" ? 2 : 1;
  return entries
    .sort((a, b) => tier(a) - tier(b) || a.localeCompare(b))
    .map((name) => path.join(dir, name));
}
const envCandidates = [
  ...discoverEnvFiles(path.join(root, "apps/web"), "apps/web/"),
  ...discoverEnvFiles(root, ""),
];
const existingEnvFiles = envCandidates.filter((p) => existsSync(p));
const envSources = existingEnvFiles.map((p) => path.relative(root, p));

if (!skipEnv) {
  if (existingEnvFiles.length === 0 && fixMode) {
    const example = path.join(root, "apps/web/.env.example");
    const target = path.join(root, "apps/web/.env.local");
    if (existsSync(example)) {
      // Safe repair: seed .env.local from the committed template (values
      // still need filling in, but the file now exists for Next to load).
      copyFileSync(example, target);
      fixed.push("created apps/web/.env.local from .env.example");
      existingEnvFiles.push(target);
      envSources.push("apps/web/.env.local");
    }
  }
  if (existingEnvFiles.length === 0) {
    issues.push(
      "No .env file found. Fix: cp apps/web/.env.example apps/web/.env.local, then fill in values" +
        (fixMode ? "" : " — or re-run with --fix to auto-copy the template."),
    );
  }
  if (existingEnvFiles.length > 0) {
    // KEY=VALUE parser over the MERGED view: first non-empty value wins,
    // in precedence order (same rules as next.config.ts's root pickup).
    // Quotes are stripped so URL checks see the real value.
    const env = {};
    // Key → file where it appears with an EMPTY value (diagnostics).
    const emptyInFiles = {};
    // Same value normalization as next.config.ts / lib/env-scan.ts:
    // straighten curly quotes, then keep only the content between a
    // leading quote and its match (KEY="" → empty, KEY="v" → v).
    const stripValue = (raw) => {
      let v = raw.trim();
      v = v.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
      const q = v[0];
      if (q === '"' || q === "'") {
        const end = v.indexOf(q, 1);
        v = end === -1 ? v.slice(1) : v.slice(1, end);
      }
      return v.trim();
    };
    for (const filePath of existingEnvFiles) {
      // Strip a UTF-8 BOM (Windows editors) so the first key parses.
      const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
      for (const line of raw.split("\n")) {
        const m = line.match(
          /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/,
        );
        if (!m) continue;
        const value = stripValue(m[2]);
        if (value !== "" && env[m[1]] === undefined) env[m[1]] = value;
        // Remember present-but-empty keys (first occurrence) — a blank
        // or quoted-empty line is the classic unfilled template.
        if (value === "" && emptyInFiles[m[1]] === undefined) {
          emptyInFiles[m[1]] = path.relative(root, filePath);
        }
      }
    }

    const required = [
      ["AUTH_SECRET", "session signing — generate: openssl rand -base64 32"],
      ["DATABASE_URL", "Postgres connection string (Neon or local)"],
      ["NEXT_PUBLIC_APP_URL", "public origin, e.g. http://localhost:3000"],
    ];
    const optional = [
      ["AUTH_URL", "NextAuth canonical origin — REQUIRED on Vercel (e.g. https://osw.hizakilabs.com); local dev works without it"],
      ["ANILIST_CLIENT_ID", "AniList connect flow"],
      ["ANILIST_CLIENT_SECRET", "AniList connect flow"],
      ["MAL_CLIENT_ID", "MyAnimeList connect flow"],
      ["MAL_CLIENT_SECRET", "MyAnimeList connect flow"],
      ["MAL_REDIRECT_URI", "MyAnimeList connect flow"],
      // Simkl AUTH V2 — all three required together (lib/simkl.ts).
      ["SIMKL_CLIENT_ID", "Simkl connect flow"],
      ["SIMKL_CLIENT_SECRET", "Simkl connect flow"],
      ["SIMKL_REDIRECT_URI", "Simkl connect flow (exact match)"],
      // Shikimori confidential OAuth client — same triple rule
      // (lib/shikimori.ts); registration at shikimori.io/oauth/applications.
      ["SHIKIMORI_CLIENT_ID", "Shikimori connect flow"],
      ["SHIKIMORI_CLIENT_SECRET", "Shikimori connect flow"],
      ["SHIKIMORI_REDIRECT_URI", "Shikimori connect flow (exact match)"],
      // MangaBaka confidential Web client + PKCE — same triple rule
      // (lib/mangabaka.ts); registration at mangabaka.org/my/apps/new.
      ["MANGABAKA_CLIENT_ID", "MangaBaka connect flow"],
      ["MANGABAKA_CLIENT_SECRET", "MangaBaka connect flow"],
      ["MANGABAKA_REDIRECT_URI", "MangaBaka connect flow (exact match)"],
      // Kitsu needs NO keys (password grant — lib/kitsu.ts); the pair is
      // only honored when a deployment somehow has its own registration.
      ["KITSU_CLIENT_ID", "optional Kitsu app registration"],
      ["KITSU_CLIENT_SECRET", "optional Kitsu app registration"],
    ];

    for (const [key, why] of required) {
      if (!env[key]) issues.push(`Missing ${key} (${why}).`);
    }
    for (const [key, why] of optional) {
      if (!env[key]) warnings.push(`${key} not set — ${why} will be disabled.`);
    }

    // Google needs BOTH halves of EITHER pair (lib/google-keys.ts rules:
    // AUTH_GOOGLE_* preferred, GOOGLE_CLIENT_* aliases accepted).
    const hasGoogle =
      Boolean(env.AUTH_GOOGLE_ID && env.AUTH_GOOGLE_SECRET) ||
      Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
    if (!hasGoogle) {
      warnings.push(
        "Google sign-in keys not set (AUTH_GOOGLE_ID/SECRET or GOOGLE_CLIENT_ID/SECRET aliases) — Google sign-in will be disabled.",
      );
    }

    // ── Auth tables: DATABASE_URL set ≠ schema pushed ──────────────
    // The worst possible time to discover `pnpm db:push` never ran is the
    // first sign-in: relation "users" does not exist → AdapterError →
    // Next's generic "Server error" screen. DATABASE_URL presence (above)
    // proves nothing about tables — ask the database itself. The checker
    // resolves the URL with the same chain as prisma.config.ts and prints
    // one JSON line; values never leave it.
    //
    // DNS preflight first: when the resolver cannot translate the host
    // (getaddrinfo EAI_AGAIN — a live failure mode on flaky networks)
    // the table probe below would just time out and LOOK like missing
    // tables. Resolve the host ourselves and say what's actually wrong.
    if (env.DATABASE_URL) {
    let dnsProblem = null;
    try {
      const dbHost = new URL(env.DATABASE_URL).hostname;
      try {
        await lookup(dbHost);
      } catch (dnsErr) {
        const code = dnsErr?.code || "";
        if (code === "EAI_AGAIN" || code === "ENOTFOUND") {
          dnsProblem = `DNS cannot resolve the database host ${dbHost} (${code}) — resolver problem, not credentials: restart the router or set DNS to 1.1.1.1 / 8.8.8.8, then re-run pnpm preflight.`;
        }
      }
    } catch {
      // Unparseable URL — the table probe below reports it better.
    }
    if (dnsProblem) {
      warnings.push(dnsProblem);
    } else {
      const probe = spawnSync(
        "node",
        [path.join(root, "packages/db/scripts/check-auth-tables.mjs")],
        { encoding: "utf8", timeout: 15000, env: process.env },
      );
      let report = null;
      try {
        report = JSON.parse(String(probe.stdout || "").trim());
      } catch {
        // Missing script or non-JSON output — reported below, not fatal.
      }
      if (report && report.ok === false && Array.isArray(report.missingAuth)) {
        if (report.legacyOnly && report.legacy?.length) {
          issues.push(
            `Auth tables exist under legacy Prisma names (${report.legacy.join(", ")}) but @auth/pg-adapter queries lowercase — re-run: pnpm db:push (recreates them from the current schema).`,
          );
        } else if (report.missingAuth.length > 0) {
          issues.push(
            `Auth tables missing in the database: ${report.missingAuth.join(", ")} — run: pnpm db:push (one-time schema push; sign-in cannot work without it).`,
          );
        }
        if (report.missingRaw?.length) {
          warnings.push(
            `Raw-SQL table(s) missing: ${report.missingRaw.join(", ")} — run pnpm db:push to create them (tracker features fall back to Prisma where implemented).`,
          );
        }
      } else if (report && report.error) {
        warnings.push(`Could not verify auth tables: ${report.error}.`);
      } else if (!report) {
        warnings.push(
          "Could not verify auth tables (checker produced no output).",
        );
      }
      }
    }

    // ── Diagnostics: why a provider is off ──────────────────────────
    // Half-configured pairs (id set, secret blank) and near-miss key
    // names — the two mistakes that look identical to the user ("still
    // not working") but have different fixes. Names/files only.
    const halves = [
      ["AniList", "ANILIST_CLIENT_ID", "ANILIST_CLIENT_SECRET"],
      ["MyAnimeList", "MAL_CLIENT_ID", "MAL_CLIENT_SECRET"],
      ["Google", "AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET"],
      ["Google (alias)", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
      ["Simkl", "SIMKL_CLIENT_ID", "SIMKL_CLIENT_SECRET"],
      ["Shikimori", "SHIKIMORI_CLIENT_ID", "SHIKIMORI_CLIENT_SECRET"],
      ["MangaBaka", "MANGABAKA_CLIENT_ID", "MANGABAKA_CLIENT_SECRET"],
      // Optional pair — half-set still means a mistake worth flagging.
      ["Kitsu (optional)", "KITSU_CLIENT_ID", "KITSU_CLIENT_SECRET"],
    ];
    for (const [label, idKey, secretKey] of halves) {
      const idSet = Boolean(env[idKey]);
      const secretSet = Boolean(env[secretKey]);
      if (idSet !== secretSet) {
        warnings.push(
          `${label} is HALF-configured: ${idSet ? idKey : secretKey} is set but ` +
            `${idSet ? secretKey : idKey} is missing/empty — both halves are required.`,
        );
      }
    }
    // Wrong-name keys whose canonical target is unset.
    const nearMiss = [
      ["ANILIST_ID", "ANILIST_CLIENT_ID"],
      ["ANILIST_SECRET", "ANILIST_CLIENT_SECRET"],
      ["MAL_ID", "MAL_CLIENT_ID"],
      ["MAL_SECRET", "MAL_CLIENT_SECRET"],
      ["GOOGLE_ID", "AUTH_GOOGLE_ID"],
      ["GOOGLE_SECRET", "AUTH_GOOGLE_SECRET"],
      ["NEXTAUTH_SECRET", "AUTH_SECRET"],
      ["NEXTAUTH_URL", "NEXT_PUBLIC_APP_URL"],
    ];
    for (const [wrong, right] of nearMiss) {
      if (env[wrong] && !env[right]) {
        warnings.push(
          `Found ${wrong} but ${right} is unset — rename ${wrong} to ${right}.`,
        );
      }
    }
    // Present-but-empty recognized keys (file exists, line is blank or
    // quoted-empty — the unfilled-template state behind 'No sign-in
    // method is configured yet' with env files present).
    for (const [key, file] of Object.entries(emptyInFiles)) {
      if (
        [
          "ANILIST_CLIENT_ID",
          "ANILIST_CLIENT_SECRET",
          "MAL_CLIENT_ID",
          "MAL_CLIENT_SECRET",
          "AUTH_GOOGLE_ID",
          "AUTH_GOOGLE_SECRET",
          "GOOGLE_CLIENT_ID",
          "GOOGLE_CLIENT_SECRET",
          "KITSU_CLIENT_ID",
          "KITSU_CLIENT_SECRET",
          "SIMKL_CLIENT_ID",
          "SIMKL_CLIENT_SECRET",
          "SIMKL_REDIRECT_URI",
          "SHIKIMORI_CLIENT_ID",
          "SHIKIMORI_CLIENT_SECRET",
          "SHIKIMORI_REDIRECT_URI",
          "MANGABAKA_CLIENT_ID",
          "MANGABAKA_CLIENT_SECRET",
          "MANGABAKA_REDIRECT_URI",
          "AUTH_SECRET",
          "DATABASE_URL",
        ].includes(key) &&
        !env[key]
      ) {
        warnings.push(`${key} is present but EMPTY in ${file} — fill it in.`);
      }
    }

    // ── Credential sweep: keys living outside every .env* file ──────
    // "My keys were in the root of the repo" — but in mykeys.txt /
    // notes.json / a backup the app never reads. Names + file labels
    // only; mirrors lib/env-scan.ts (root + apps/web, depth ≤ 2,
    // text-ish files, placeholder values ignored).
    const CRED = [
      "ANILIST_CLIENT_ID",
      "ANILIST_CLIENT_SECRET",
      "MAL_CLIENT_ID",
      "MAL_CLIENT_SECRET",
      "AUTH_GOOGLE_ID",
      "AUTH_GOOGLE_SECRET",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "AUTH_SECRET",
    ];
    const TEXT_EXT = new Set([
      ".txt", ".json", ".ini", ".cfg", ".conf", ".yaml", ".yml",
      ".properties", ".csv", ".log", ".env",
    ]);
    const NAME_SIGNAL = /(env|key|secret|cred|token|auth|private|backup)/i;
    const PLACEHOLDER =
      /^(x{3,}|example|changeme|change-?me|your[-_]|todo|paste|insert|xxx)/i;
    const sweepHits = [];
    const sweepDir = (dir, prefix, depth) => {
      let entries = [];
      try {
        entries = readdirSync(dir);
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.startsWith(".env") || entry.includes("example")) continue;
        const full = path.join(dir, entry);
        let st;
        try {
          st = statSync(full);
        } catch {
          continue;
        }
        if (st.isDirectory()) {
          if (
            ![".git", "node_modules", ".next", "dist", "build", ".turbo"].includes(entry) &&
            depth < 2
          ) {
            sweepDir(full, `${prefix}${entry}/`, depth + 1);
          }
          continue;
        }
        if (st.size > 200_000) continue;
        const ext = path.extname(entry).toLowerCase();
        const nameHit = NAME_SIGNAL.test(entry);
        if (!TEXT_EXT.has(ext) && !nameHit) continue;
        if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".md"].includes(ext) && !nameHit) {
          continue;
        }
        let raw;
        try {
          raw = readFileSync(full, "utf8").replace(/^\uFEFF/, "");
        } catch {
          continue;
        }
        if (raw.includes("\0")) continue;
        const keys = new Set();
        for (const line of raw.split("\n")) {
          const m = line.match(/^\s*"?([A-Za-z_][A-Za-z0-9_]*)"?\s*[=:]\s*(.+?)\s*$/);
          if (!m || !CRED.includes(m[1])) continue;
          const value = stripValue(m[2]);
          if (value.length < 4 || PLACEHOLDER.test(value)) continue;
          if (/^https?:|^localhost/i.test(value)) continue;
          keys.add(m[1]);
        }
        if (keys.size > 0) {
          sweepHits.push(`${prefix}${entry} (${[...keys].sort().join(", ")})`);
        }
      }
    };
    sweepDir(root, "", 0);
    sweepDir(path.join(root, "apps/web"), "apps/web/", 0);
    // Only interesting while the env files themselves are unusable —
    // a working deployment never needs this nudge.
    const anyProvider =
      (env.ANILIST_CLIENT_ID && env.ANILIST_CLIENT_SECRET) ||
      (env.MAL_CLIENT_ID && env.MAL_CLIENT_SECRET) ||
      ((env.AUTH_GOOGLE_ID && env.AUTH_GOOGLE_SECRET) ||
        (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET));
    if (!anyProvider && sweepHits.length > 0) {
      warnings.push(
        `Credential values found OUTSIDE every .env* file: ${sweepHits.join("; ")} — ` +
          "the app only reads .env* files; copy the values into apps/web/.env.local and restart.",
      );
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
  `  ✓ Toolchain OK (pnpm ${pnpmCheck.stdout?.trim() ?? "?"}), Prisma client present, Node ${process.versions.node}${
    skipEnv
      ? ", env checks skipped (--ci)"
      : envSources.length > 0
        ? `, env: ${envSources.join(" + ")}`
        : ""
  }.\n`,
);
console.log("Next: pnpm dev\n");
