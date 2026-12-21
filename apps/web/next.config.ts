// apps/web/next.config.ts
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// ── Root .env pickup ────────────────────────────────────────────────────
// Next.js only auto-loads apps/web/.env* — a keys file at the REPO ROOT
// (where many people — including this project's own setups — naturally
// put theirs) was silently invisible, producing "No sign-in method is
// configured yet" despite perfectly valid keys. Merge root .env.local and
// .env into process.env HERE (config load runs at server startup, before
// any request), with strict precedence:
//
//   live process.env  >  apps/web/.env* (any non-empty value)  >  root .env.local  >  root .env
//
// Deterministic regardless of when Next loads the app-dir files:
//   • a key defined NON-EMPTY in any apps/web/.env* file is skipped here
//     (the app dir is the documented source of truth);
//   • an existing process.env value is never overwritten;
//   • empty app-dir values count as "unset" so a root value can fill them.
// Only key NAMES are ever logged — never values.
const APP_DIR = import.meta.dirname;
const REPO_ROOT = path.join(APP_DIR, "../..");

/** Parse one env file into a KEY → value map (comments/blank lines skipped). */
function parseEnvFile(filePath: string): Map<string, string> {
  const out = new Map<string, string>();
  try {
    for (const line of readFileSync(filePath, "utf8").split("\n")) {
      const m = line.match(
        /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/,
      );
      if (!m) continue; // comment or malformed line
      let value = m[2];
      // Strip one layer of matching quotes ("…" or '…') — dotenv semantics.
      if (
        value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'")))
      ) {
        value = value.slice(1, -1);
      }
      out.set(m[1], value);
    }
  } catch {
    // Unreadable file — treated as absent (caller checks existsSync first).
  }
  return out;
}

function loadRootEnv(): void {
  // 1) Keys already provided NON-EMPTY by the app dir's own env files win.
  const appProvided = new Set<string>();
  try {
    for (const entry of readdirSync(APP_DIR)) {
      // Every .env* file EXCEPT templates (…example…) — values included.
      if (!entry.startsWith(".env") || entry.includes("example")) continue;
      for (const [key, value] of parseEnvFile(path.join(APP_DIR, entry))) {
        if (value.trim() !== "") appProvided.add(key);
      }
    }
  } catch {
    // No app-dir env files at all — root becomes the only source.
  }

  // 2) Merge root files: .env first, .env.local applied last so it wins.
  const merged = new Map<string, string>();
  for (const name of [".env", ".env.local"]) {
    const filePath = path.join(REPO_ROOT, name);
    if (!existsSync(filePath)) continue;
    for (const [key, value] of parseEnvFile(filePath)) merged.set(key, value);
  }

  // 3) Fill only gaps: skip app-provided keys and live process.env values.
  const applied: string[] = [];
  for (const [key, value] of merged) {
    if (value === "" || appProvided.has(key)) continue;
    if (process.env[key] === undefined) {
      process.env[key] = value;
      applied.push(key);
    }
  }
  if (applied.length > 0) {
    // Names only — safe for logs. Tells operators their root file is live.
    console.log(
      `[env] repo-root .env: merged ${applied.length} key(s) → ${applied.join(", ")}`,
    );
  }
}

loadRootEnv();

const nextConfig: NextConfig = {
  // Don't advertise the framework in the X-Powered-By header (minor
  // fingerprinting surface — off by default in production hardening).
  poweredByHeader: false,
  // Explicit Turborepo-aware root: without it Next infers the workspace root
  // from the app directory and can fail to resolve `next/package.json` (seen
  // as "Next.js inferred your workspace root, but it may not be correct").
  // The repo root also lets Turbopack resolve the workspace packages.
  turbopack: {
    root: path.join(import.meta.dirname, "../.."),
  },
  // Workspace packages ship raw TypeScript (their entry points are
  // src/index.ts files with the Prisma-generated client under
  // packages/db/src/generated), so Next must compile them as part of this
  // app instead of treating them as prebuilt node_modules.
  transpilePackages: ["@otaku-sync/db", "@otaku-sync/sync-core"],
  // Keep plain-JavaScript CJS packages out of the server bundle. Next
  // already externalizes `pg` by default; it is listed explicitly so the
  // intent is clear. The Prisma-generated client is intentionally NOT
  // externalized — it lives inside the workspace and must be transpiled.
  serverExternalPackages: ["pg"],
  images: {
    // next/image refuses remote hosts without an allowlist; Google OAuth
    // avatars come from lh3.googleusercontent.com (session.user.image).
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
};

export default nextConfig;
