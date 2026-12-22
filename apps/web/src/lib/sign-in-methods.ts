// apps/web/src/lib/sign-in-methods.ts
//
// Which providers has this user actually signed in with / linked? Used by
// Settings → Account to replace the old hardcoded "Signed in via Google"
// line — wrong ever since A0.0.13 added the AniList/MAL sign-in bridges.
//
// Reads BOTH places an Account row can live, mirroring lib/trackers.ts'
// dual-source philosophy (which table exists depends on how a deployment
// was provisioned):
//   1. raw `accounts` table — where the Auth.js pg-adapter writes (its
//      unquoted SQL folds to the lowercase name; the legacy schema.sql
//      created the same name).
//   2. Prisma `Account` model — deployments provisioned purely by
//      `pnpm db:push`.
// Soft-fails to [] when the database is unreachable; callers hide the
// line instead of rendering a wrong claim.
import { Pool } from "@neondatabase/serverless";
import { prisma } from "@otaku-sync/db";

// One module-level pool (same contract as lib/trackers.ts: queries fail
// soft when DATABASE_URL is unset, callers never see a throw).
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Display order for the common providers; unknown ids sort alphabetically
// AFTER these so future adapters land in a stable spot.
const PROVIDER_ORDER = [
  "google",
  "anilist",
  "myanimelist",
  "simkl",
  "shikimori",
  "mangabaka",
  "animeoshi",
  "mangaupdates",
  "kitsu",
];

// Human labels for known provider ids (Auth.js provider ids are stable).
const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  anilist: "AniList",
  myanimelist: "MyAnimeList",
  simkl: "Simkl",
  shikimori: "Shikimori",
  mangabaka: "MangaBaka",
  animeoshi: "AnimeOshi",
  mangaupdates: "MangaUpdates",
  kitsu: "Kitsu",
};

/** Human-readable label for a provider id (falls back to the raw id). */
export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

/**
 * All provider identities linked to a user, deduplicated and in display
 * order. Never throws — an unreachable database yields [].
 */
export async function getSignInProviders(userId: string): Promise<string[]> {
  const found = new Set<string>();

  // 1) Raw `accounts` table (Auth.js pg-adapter / legacy schema.sql).
  try {
    const result = await pool.query(
      'SELECT DISTINCT provider FROM accounts WHERE "userId" = $1',
      [userId],
    );
    for (const row of result.rows) {
      if (row.provider) found.add(String(row.provider));
    }
  } catch {
    // Table missing or DB unreachable — fall through to the Prisma read.
  }

  // 2) Prisma Account model (db-push-only deployments).
  try {
    const rows = await prisma.account.findMany({
      where: { userId },
      select: { provider: true },
      distinct: ["provider"],
    });
    for (const row of rows) found.add(row.provider);
  } catch {
    // Model's table not provisioned — same soft-fail contract as above.
  }

  return [...found].sort((a, b) => {
    const ai = PROVIDER_ORDER.indexOf(a);
    const bi = PROVIDER_ORDER.indexOf(b);
    if (ai === -1 && bi === -1) return a.localeCompare(b);
    if (ai === -1) return 1; // unknown → after known
    if (bi === -1) return -1;
    return ai - bi;
  });
}

/**
 * Render string for the Settings → Account line:
 *   null                      → hide the line (nothing known: JWT
 *                               fallback session or DB unreachable)
 *   "Signed in via AniList"   → exactly one method
 *   "Sign-in methods: Google · AniList" → several linked methods
 */
export function describeSignInMethods(providers: string[]): string | null {
  if (providers.length === 0) return null;
  const labels = providers.map(providerLabel);
  if (labels.length === 1) return `Signed in via ${labels[0]}`;
  return `Sign-in methods: ${labels.join(" · ")}`;
}
