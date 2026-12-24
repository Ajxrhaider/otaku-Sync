#!/usr/bin/env bash
# deploy/build.sh — server-side build for the cPanel test deployment.
# Run from the repo checkout:  bash deploy/build.sh
#
# Steps: pinned pnpm → frozen install → turbo build (db:generate runs
# first via turbo.json dependsOn) → copy static/public assets into the
# standalone bundle (Next does NOT copy them; deploy/passenger.cjs
# serves them from there). Names-only output; never prints secrets.
set -euo pipefail
cd "$(dirname "$0")/.."

# pnpm is pinned by the root "packageManager" field (pnpm@9.0.0).
# corepack ships with Node 22; the npm -g fallback covers hosts where
# corepack's shims cannot be written to the Node install directory.
if ! command -v pnpm >/dev/null 2>&1; then
  echo "[build] enabling pnpm…"
  corepack enable pnpm 2>/dev/null || npm install -g pnpm@9.0.0
fi
pnpm --version

# cPanel accounts are capped (2 GB shown) — cap the Node heap below the
# account limit so `next build` OOMs gracefully instead of taking the
# whole account down. Override by exporting NODE_OPTIONS yourself.
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1536}"

echo "[build] install (frozen lockfile)…"
pnpm install --frozen-lockfile

echo "[build] turbo build (db:generate → next build, standalone output)…"
pnpm build

echo "[build] copying static assets into the standalone bundle…"
node deploy/copy-assets.mjs

echo "[build] OK. Restart the app: cPanel → Setup Node.js App → Restart."
