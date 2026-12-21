// apps/web/src/lib/trackers.ts
//
// Unified tracker-credential access.
//
// History: this repo grew TWO writers for tracker credentials — raw SQL
// against `tracker_credentials` (AniList callback + old dashboard query) and
// Prisma's `trackerCredential` model (MAL callback + token refresh). Which
// tables actually exist depends on how a deployment was provisioned, and the
// split meant AniList links didn't show in /api/credentials while MAL links
// didn't show on the dashboard.
//
// This module fixes the split-brain:
//   READS  — query both sources and merge (deduplicated, raw first).
//   WRITES — attempt both sources; succeed if at least one accepts, so no
//            flow breaks on a deployment that only has one of the tables.
// When the project standardises on Prisma-only (after `pnpm db push` on
// every environment) the raw branch simply starts failing harmlessly.

import { Pool } from "@neondatabase/serverless";
import { prisma } from "@otaku-sync/db";

// Normalized shape every consumer (dashboard, /api/credentials) works with.
export interface TrackerInfo {
  platform: string;
  username: string;
}

// One module-level pool; queries against it fail soft when DATABASE_URL is
// unset (e.g. sandbox builds) — callers always get [] / null instead of a
// thrown error from an unconfigured environment.
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/** Read connected trackers from the legacy raw table (best-effort). */
async function readRaw(userId: string): Promise<TrackerInfo[]> {
  try {
    const result = await pool.query(
      'SELECT platform, username FROM tracker_credentials WHERE "userId" = $1',
      [userId],
    );
    return result.rows.map((row) => ({
      platform: String(row.platform),
      username: String(row.username ?? ""),
    }));
  } catch {
    // Table missing or DB unreachable — treat as "nothing stored here".
    return [];
  }
}

/** Read connected trackers from the Prisma `TrackerCredential` model. */
async function readPrisma(userId: string): Promise<TrackerInfo[]> {
  try {
    const rows = await prisma.trackerCredential.findMany({
      where: { userId },
      select: { platform: true, trackerUsername: true },
    });
    return rows.map((row) => ({
      platform: row.platform,
      username: row.trackerUsername,
    }));
  } catch {
    // Model's table not provisioned yet — same soft-fail contract as raw.
    return [];
  }
}

/**
 * All trackers linked to a user, merged across both storage sources.
 * Raw results win on duplicate platforms (that's where existing AniList
 * connections live).
 */
export async function getConnectedTrackers(
  userId: string,
): Promise<TrackerInfo[]> {
  const [raw, viaPrisma] = await Promise.all([
    readRaw(userId),
    readPrisma(userId),
  ]);

  const merged = new Map<string, TrackerInfo>();
  for (const info of [...raw, ...viaPrisma]) {
    if (!merged.has(info.platform)) {
      merged.set(info.platform, info);
    }
  }
  return [...merged.values()];
}

// Credentials written by a connect callback (AniList or MAL).
export interface UpsertTrackerInput {
  userId: string;
  platform: string;
  accessToken: string;
  refreshToken?: string | null;
  username: string;
  expiresAt?: Date | null;
}

/**
 * Persist a tracker connection to BOTH storage sources (best-effort).
 * Throws only when neither write succeeds — callers surface a 500 then.
 * Returns which stores accepted the write (useful for logging/diagnostics).
 */
export async function upsertTrackerCredential(
  input: UpsertTrackerInput,
): Promise<{ raw: boolean; prisma: boolean }> {
  const results = { raw: false, prisma: false };
  const errors: unknown[] = [];

  // 1) Legacy raw table (used by the dashboard's original query path).
  try {
    await pool.query(
      `INSERT INTO tracker_credentials ("userId", platform, access_token, refresh_token, username)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ("userId", platform)
       DO UPDATE SET access_token = EXCLUDED.access_token,
                     refresh_token = EXCLUDED.refresh_token,
                     username = EXCLUDED.username`,
      [
        input.userId,
        input.platform,
        input.accessToken,
        input.refreshToken ?? null,
        input.username,
      ],
    );
    results.raw = true;
  } catch (err) {
    errors.push(err);
  }

  // 2) Prisma model (MAL callback + refresh flow depend on this one).
  try {
    await prisma.trackerCredential.upsert({
      where: {
        userId_platform: {
          userId: input.userId,
          platform: input.platform,
        },
      },
      update: {
        access_token: input.accessToken,
        refresh_token: input.refreshToken ?? null,
        trackerUsername: input.username,
        expires_at: input.expiresAt ?? null,
      },
      create: {
        userId: input.userId,
        platform: input.platform,
        access_token: input.accessToken,
        refresh_token: input.refreshToken ?? null,
        trackerUsername: input.username,
        expires_at: input.expiresAt ?? null,
      },
    });
    results.prisma = true;
  } catch (err) {
    errors.push(err);
  }

  if (!results.raw && !results.prisma) {
    console.error(
      "[trackers] credential upsert failed on every storage backend:",
      errors,
    );
    throw new Error("Could not persist tracker credentials");
  }

  return results;
}

/**
 * Remove a tracker connection for a user from BOTH storage sources
 * (best-effort, mirroring the write path above). Succeeds when at least one
 * backend accepted the delete OR when no row existed at all (idempotent —
 * pressing Disconnect twice must not error). Returns which stores changed.
 */
export async function disconnectTracker(
  userId: string,
  platform: string,
): Promise<{ raw: boolean; prisma: boolean }> {
  const results = { raw: false, prisma: false };

  // 1) Legacy raw table.
  try {
    const res = await pool.query(
      'DELETE FROM tracker_credentials WHERE "userId" = $1 AND platform = $2',
      [userId, platform],
    );
    // rowCount 0 = nothing stored here, which still counts as "not present".
    results.raw = (res.rowCount ?? 0) > 0;
  } catch {
    results.raw = false; // table missing — nothing to delete
  }

  // 2) Prisma model.
  try {
    const res = await prisma.trackerCredential.deleteMany({
      where: { userId, platform },
    });
    results.prisma = res.count > 0;
  } catch {
    results.prisma = false; // model's table not provisioned
  }

  return results;
}

/**
 * Fetch a stored access token for one platform (raw first, Prisma fallback).
 * Returns null when nothing is stored or the database is unreachable.
 */
export async function getAccessToken(
  userId: string,
  platform: string,
): Promise<string | null> {
  try {
    const raw = await pool.query(
      'SELECT access_token FROM tracker_credentials WHERE "userId" = $1 AND platform = $2 LIMIT 1',
      [userId, platform],
    );
    if (raw.rows.length > 0 && raw.rows[0].access_token) {
      return String(raw.rows[0].access_token);
    }
  } catch {
    // fall through to Prisma
  }

  try {
    const row = await prisma.trackerCredential.findUnique({
      where: { userId_platform: { userId, platform } },
      select: { access_token: true },
    });
    return row?.access_token ?? null;
  } catch {
    return null;
  }
}
