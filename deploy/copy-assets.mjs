// deploy/copy-assets.mjs — post-build asset staging for standalone.
//
// Next's standalone output does NOT copy `.next/static` or `public`
// into the bundle (verified on Next 16.5.3, monorepo layout), yet the
// standalone server resolves both from its own directory
// (`dir = __dirname` in .next/standalone/apps/web/server.js). Without
// this copy every page loads with broken CSS/JS and 404 assets.
//
// Called by deploy/build.sh after `pnpm build`. Idempotent.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const webDir = path.resolve(import.meta.dirname, "..", "apps", "web");
const target = path.join(webDir, ".next", "standalone", "apps", "web");

if (!existsSync(path.join(target, "server.js"))) {
  console.error(
    `[copy-assets] standalone server not found at ${target}/server.js — run \`pnpm build\` first (output: "standalone").`,
  );
  process.exit(1);
}

// .next/static → <standalone>/apps/web/.next/static
mkdirSync(path.join(target, ".next"), { recursive: true });
cpSync(path.join(webDir, ".next", "static"), path.join(target, ".next", "static"), {
  recursive: true,
});

// public/ → <standalone>/apps/web/public
const publicSrc = path.join(webDir, "public");
if (existsSync(publicSrc)) {
  cpSync(publicSrc, path.join(target, "public"), { recursive: true });
}

console.log(`[copy-assets] staged .next/static + public → ${target}`);
