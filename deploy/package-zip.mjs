// deploy/package-zip.mjs
//
// Assemble a self-contained ZIP of the built app for cPanel File Manager
// deployment (the no-SSH path: upload → Extract → Setup Node.js App →
// point the startup file at deploy/passenger.cjs). Companion guide:
// DEPLOY-ZIP.md at the repo root.
//
// The package is complete by construction — it contains everything the
// standalone server needs at runtime (server bundle, pruned node_modules,
// static assets, public files, the Passenger adapter) and NOTHING it
// doesn't (no credentials, no git history, no dev tooling, no build
// step on the host). Run `bash deploy/build.sh` FIRST.
//
// SYMLINK RULE (learned the hard way): the standalone tree's node_modules
// uses pnpm's symlink layout — e.g. next resolves through
// node_modules/.pnpm/<pkg>/node_modules/... — and Node only FINDS the
// virtual store by realpath-ing those symlinks. Materializing the
// symlinks (dereference / cp -rL) breaks resolution ("Cannot find module
// '@swc/helpers/...'"). The ZIP therefore STORES symlinks as symlinks
// (`zip -y`); they are all RELATIVE and intra-tree, so a Linux-side
// extraction (cPanel Extract = unzip) restores the layout byte-for-byte.
// Never extract this ZIP on Windows for deployment purposes.
//
//   node deploy/package-zip.mjs
//
// Output: .deploy-package/otaku-sync-test.zip (+ size / sha256 report).

import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import process from "node:process";

const ROOT = process.cwd();
const STANDALONE_SERVER = path.join(
  ROOT,
  "apps/web/.next/standalone/apps/web/server.js",
);
const OUT_DIR = path.join(ROOT, ".deploy-package");
const ZIP = path.join(OUT_DIR, "otaku-sync-test.zip");

if (!existsSync(STANDALONE_SERVER)) {
  console.error(
    "[package] standalone bundle missing — run `bash deploy/build.sh` first.",
  );
  process.exit(1);
}

// Fresh staging dir: <OUT_DIR>/otaku-sync-test/ mirrors the subset of the
// repo layout Passenger expects — deploy/passenger.cjs two levels above
// apps/web/.next/standalone/apps/web/server.js, exactly like in the repo.
const STAGE = path.join(OUT_DIR, "otaku-sync-test");
rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(path.join(STAGE, "deploy"), { recursive: true });

// 1) Passenger adapter — unchanged; its relative require matches this layout.
cpSync(
  path.join(ROOT, "deploy/passenger.cjs"),
  path.join(STAGE, "deploy/passenger.cjs"),
);

// 2) The whole standalone tree, symlinks preserved (see the rule above).
cpSync(path.join(ROOT, "apps/web/.next/standalone"), path.join(STAGE, "apps/web/.next/standalone"), {
  recursive: true,
});

// 3) Minimal root package.json — cPanel's Setup Node.js App form wants
//    one at the application root; zero dependencies so an accidental
//    "Run NPM Install" click is a fast no-op (workspace:* specs would
//    break npm).
const pkg = {
  name: "otaku-sync-test",
  private: true,
  version: JSON.parse(readFileSync(path.join(ROOT, "apps/web/package.json")))
    .version,
  engines: { node: ">=22" },
};
writeFileSync(path.join(STAGE, "package.json"), JSON.stringify(pkg, null, 2));

// 4) The ZIP deployment guide rides along so it's at hand on the host.
const guide = path.join(ROOT, "DEPLOY-ZIP.md");
if (existsSync(guide)) {
  cpSync(guide, path.join(STAGE, "DEPLOY-ZIP.md"));
}

// Next's standalone output emits some node_modules symlinks as ABSOLUTE
// paths into the machine that ran the build — they dangle everywhere
// else (including the deployment host). Normalize: map any absolute
// target from the original standalone root onto its staging mirror and
// rewrite the link RELATIVE. Targets outside the standalone root are a
// packaging gap (the dependency wasn't traced into the bundle) — refuse
// loudly rather than ship a package that 500s on the host.
const ORIG_STANDALONE_ROOT = path.join(ROOT, "apps/web/.next/standalone");
const STAGE_STANDALONE_ROOT = path.join(
  STAGE,
  "apps/web/.next/standalone",
);
function normalizeSymlinks(dir) {
  const bad = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      const target = readlinkSync(full);
      let mapped = path.isAbsolute(target)
        ? path.join(
            STAGE_STANDALONE_ROOT,
            path.relative(ORIG_STANDALONE_ROOT, target),
          )
        : path.resolve(path.dirname(full), target);
      if (!mapped.startsWith(STAGE + path.sep)) {
        bad.push(`${full} → escapes package: ${target}`);
        continue;
      }
      if (!existsSync(mapped)) {
        bad.push(`${full} → dangling after mapping: ${target}`);
        continue;
      }
      if (target !== path.relative(path.dirname(full), mapped)) {
        rmSync(full);
        symlinkSync(path.relative(path.dirname(full), mapped), full);
      }
    } else if (entry.isDirectory()) {
      bad.push(...normalizeSymlinks(full));
    }
  }
  return bad;
}
const badLinks = normalizeSymlinks(STAGE);
if (badLinks.length > 0) {
  console.error("[package] refusing to zip — unresolvable symlinks:");
  for (const b of badLinks) console.error("  " + b);
  process.exit(1);
}

// Final audit: staging must now contain ONLY relative, intra-tree links.
function auditSymlinks(dir) {
  const bad = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      const target = readlinkSync(full);
      if (path.isAbsolute(target)) {
        bad.push(`${full} → absolute ${target}`);
        continue;
      }
      const resolved = path.resolve(path.dirname(full), target);
      if (!resolved.startsWith(STAGE + path.sep)) {
        bad.push(`${full} → escapes package: ${target}`);
      }
    } else if (entry.isDirectory()) {
      bad.push(...auditSymlinks(full));
    }
  }
  return bad;
}
const residual = auditSymlinks(STAGE);
if (residual.length > 0) {
  console.error("[package] refusing to zip — unsafe symlinks remain:");
  for (const b of residual) console.error("  " + b);
  process.exit(1);
}

// Sanity: no environment files may ride along (values never leave the
// machine that holds them — names/purposes live in DEPLOY-TEST.md).
const envFiles = execSync(
  `find "${STAGE}" -name ".env*" -not -name ".env.example" | wc -l`,
)
  .toString()
  .trim();
if (envFiles !== "0") {
  console.error("[package] refusing to zip: environment files in staging");
  process.exit(1);
}

// 5) Zip — `-y` stores symlinks as symlinks (pnpm layout preserved).
execSync(
  `cd "${OUT_DIR}" && rm -f otaku-sync-test.zip && zip -rqy otaku-sync-test.zip otaku-sync-test`,
  { stdio: "inherit" },
);

const bytes = Number(execSync(`stat -c%s "${ZIP}"`).toString().trim());
const files = execSync(`cd "${OUT_DIR}" && unzip -l otaku-sync-test.zip | tail -1`)
  .toString()
  .trim();
const sha = createHash("sha256").update(readFileSync(ZIP)).digest("hex");

console.log(`[package] ${ZIP}`);
console.log(`[package] size: ${(bytes / 1024 / 1024).toFixed(1)} MB`);
console.log(`[package] ${files}`);
console.log(`[package] sha256: ${sha}`);
console.log(
  "[package] Upload via cPanel File Manager, extract OUTSIDE the doc root, then follow DEPLOY-ZIP.md phase Z3+.",
);
