// apps/web/src/lib/mapping-resolver.ts
//
// Cross-platform id mapping ("rosetta stone") lookups. Two storage worlds
// exist here on purpose (same situation as tracker credentials):
//   1) raw `anime_mappings` table — the path /api/sync has always used, and
//   2) Prisma's AnimeMapping model — provisioned by `pnpm db push`.
// Reads try raw first and fall back to Prisma, so mapping lookups work on
// every deployment shape. Writes (findOrCreate) go through Prisma because
// only the push-based world has the full column set.

import { Pool } from "@neondatabase/serverless";
import { prisma } from "@otaku-sync/db";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Raw-table column per accepted source platform. STRICT allowlist: user
// input must never be interpolated into SQL identifiers (this used to be a
// string-concatenation SQL injection vector in /api/sync).
const RAW_ID_COLUMNS: Record<string, string> = {
  anilist: "anilist_id",
  mal: "mal_id",
  myanimelist: "mal_id",
  kitsu: "kitsu_id",
  simkl: "simkl_id",
  shikimori: "shikimori_id",
  anidb: "anidb_id",
  animeplanet: "animeplanet_id",
  mangaupdates: "mangaupdates_id",
};

// Prisma field name per source platform (camelCase model columns).
const PRISMA_ID_FIELDS: Record<
  string,
  "anilistId" | "malId" | "kitsuId" | "simklId" | "shikimoriId" | "anidbId"
> = {
  anilist: "anilistId",
  mal: "malId",
  myanimelist: "malId",
  kitsu: "kitsuId",
  simkl: "simklId",
  shikimori: "shikimoriId",
  anidb: "anidbId",
};

// Normalized mapping result consumed by /api/sync.
export interface MappedAnime {
  /** Target AniList media id (null when the entry has no AniList row). */
  anilistId: number | null;
  /** Best-effort human title for activity logs (may be null). */
  title: string | null;
}

/**
 * Look up a mapping row by one platform's id. Raw table first (with the
 * allowlisted column), Prisma model as fallback. Returns null when the
 * platform is unknown or no row exists anywhere.
 */
export async function findAnimeMappingByPlatform(
  platform: string,
  externalId: number,
): Promise<MappedAnime | null> {
  const column = RAW_ID_COLUMNS[platform];
  if (!column) return null; // unsupported source platform

  // 1) Raw `anime_mappings` (proven path in this repo). SELECT * keeps this
  //    resilient to whichever title columns a deployment happens to have.
  try {
    const result = await pool.query(
      `SELECT * FROM anime_mappings WHERE ${column} = $1 LIMIT 1`,
      [externalId],
    );
    const row = result.rows[0];
    if (row) {
      const title =
        row.title ?? row.title_romaji ?? row.titleRomaji ?? row.name ?? null;
      return {
        anilistId: row.anilist_id != null ? Number(row.anilist_id) : null,
        title: title != null ? String(title) : null,
      };
    }
  } catch {
    // Column/table may not exist in this deployment → try Prisma next.
  }

  // 2) Prisma AnimeMapping (push-based deployments).
  const field = PRISMA_ID_FIELDS[platform];
  if (field) {
    try {
      const match = await prisma.animeMapping.findFirst({
        where: { [field]: externalId },
      });
      if (match) {
        return {
          anilistId: match.anilistId ?? null,
          title: match.titleRomaji ?? match.titleEnglish ?? null,
        };
      }
    } catch {
      // Table not provisioned — fall through to "not found".
    }
  }

  return null;
}

interface LookupQuery {
  titleRomaji: string;
  titleEnglish?: string;
  anilistId?: number;
  malId?: number;
}

/**
 * Find an existing master mapping by id or title, creating one when nothing
 * matches. Used by future import/backfill tooling (currently exported for
 * the sync engine's dispatcher work — see packages/sync-core roadmap).
 */
export async function findOrCreateAnimeMapping(query: LookupQuery) {
  // 1. Try to locate an existing translation node by direct structural platform IDs
  if (query.anilistId) {
    const match = await prisma.animeMapping.findUnique({
      where: { anilistId: query.anilistId },
    });
    if (match) return match;
  }

  if (query.malId) {
    const match = await prisma.animeMapping.findUnique({
      where: { malId: query.malId },
    });
    if (match) return match;
  }

  // 2. Fallback: Query indexed text names across Romaji or English fields
  const textMatch = await prisma.animeMapping.findFirst({
    where: {
      OR: [
        {
          titleRomaji: {
            equals: query.titleRomaji,
            mode: "insensitive" as const,
          },
        },
        ...(query.titleEnglish
          ? [
              {
                titleEnglish: {
                  equals: query.titleEnglish,
                  mode: "insensitive" as const,
                },
              },
            ]
          : []),
      ],
    },
  });

  if (textMatch) {
    // Dynamically update the entry if missing an ID we now possess
    const updates: Record<string, number> = {};
    if (query.anilistId && !textMatch.anilistId) {
      updates.anilistId = query.anilistId;
    }
    if (query.malId && !textMatch.malId) {
      updates.malId = query.malId;
    }

    if (Object.keys(updates).length > 0) {
      return await prisma.animeMapping.update({
        where: { id: textMatch.id },
        data: updates,
      });
    }
    return textMatch;
  }

  // 3. Fallback 2: Record doesn't exist anywhere yet. Register it as a new master record node.
  console.log(
    `[Mapping System] Creating new master mapping node for: ${query.titleRomaji}`,
  );
  return await prisma.animeMapping.create({
    data: {
      titleRomaji: query.titleRomaji,
      titleEnglish: query.titleEnglish || null,
      anilistId: query.anilistId || null,
      malId: query.malId || null,
    },
  });
}
