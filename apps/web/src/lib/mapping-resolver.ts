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

// ---------------------------------------------------------------------------
// Library matching: the mapping ROW id (cuid) for a platform id, either kind.
// Used by the library import to build `mapping:<id>` match keys so the same
// title imported from two platforms lands on one record. Returns null when
// the platform has no id column, the id isn't numeric where the column is
// numeric (MangaUpdates base36 codes), or no row exists.
// ---------------------------------------------------------------------------

const LIBRARY_MAPPING_FIELDS: Record<
  string,
  | {
      kind: "anime";
      field:
        | "anilistId"
        | "malId"
        | "kitsuId"
        | "simklId"
        | "shikimoriId"
        | "anidbId";
    }
  | {
      kind: "manga";
      field:
        | "anilistId"
        | "malId"
        | "kitsuId"
        | "shikimoriId"
        | "mangaupdatesId"
        | "mangabakaId";
    }
> = {
  anilist: { kind: "anime", field: "anilistId" },
  myanimelist: { kind: "anime", field: "malId" },
  mal: { kind: "anime", field: "malId" },
  kitsu: { kind: "anime", field: "kitsuId" },
  simkl: { kind: "anime", field: "simklId" },
  shikimori: { kind: "anime", field: "shikimoriId" },
  anidb: { kind: "anime", field: "anidbId" },
};

const LIBRARY_MAPPING_FIELDS_MANGA: Record<
  string,
  {
    field:
      | "anilistId"
      | "malId"
      | "kitsuId"
      | "shikimoriId"
      | "mangaupdatesId"
      | "mangabakaId";
  }
> = {
  anilist: { field: "anilistId" },
  myanimelist: { field: "malId" },
  mal: { field: "malId" },
  kitsu: { field: "kitsuId" },
  shikimori: { field: "shikimoriId" },
  mangaupdates: { field: "mangaupdatesId" },
  mangabaka: { field: "mangabakaId" },
};

/**
 * Mapping row id for (kind, platform, externalId), or null.
 * String-id columns (mangabakaId) take the raw value; numeric columns only
 * accept parseable integers (MU base36 codes fall back to title matching).
 */
export async function findLibraryMappingId(
  kind: "anime" | "manga",
  platform: string,
  externalId: string,
): Promise<string | null> {
  const numeric = Number(externalId);
  const isInt = Number.isInteger(numeric) && numeric > 0;
  try {
    if (kind === "manga") {
      const spec = LIBRARY_MAPPING_FIELDS_MANGA[platform];
      if (!spec) return null;
      if (spec.field === "mangabakaId") {
        const match = await prisma.mangaMapping.findFirst({
          where: { mangabakaId: externalId },
          select: { id: true },
        });
        return match?.id ?? null;
      }
      if (!isInt) return null;
      const match = await prisma.mangaMapping.findFirst({
        where: { [spec.field]: numeric },
        select: { id: true },
      });
      return match?.id ?? null;
    }
    const spec = LIBRARY_MAPPING_FIELDS[platform];
    if (!spec || spec.kind !== "anime") return null;
    if (!isInt) return null;
    const match = await prisma.animeMapping.findFirst({
      where: { [spec.field]: numeric },
      select: { id: true },
    });
    return match?.id ?? null;
  } catch {
    // Mapping table not provisioned in this deployment → title fallback.
    return null;
  }
}

/** Map key for bulk mapping prefetches: `kind:platform:externalId`. */
export function libraryMappingCandidateKey(
  kind: "anime" | "manga",
  platform: string,
  externalId: string,
): string {
  return `${kind}:${platform}:${externalId}`;
}

/**
 * Mapping rows for a WHOLE import batch: one findMany per (kind, platform)
 * pair instead of 1–4 findFirst round trips per item. The pooler RTT
 * dominated a 2,643-title import (~1.2 s each); this cuts the mapping
 * lookups to a handful of queries per import. Unknown platforms and
 * non-integer ids on numeric columns stay null (same rules as
 * findLibraryMappingId); a missing/unprovisioned table leaves everything
 * null → title fallback, exactly like the per-item path's catch.
 */
export async function bulkFindLibraryMappingIds(
  candidates: ReadonlyArray<{
    kind: "anime" | "manga";
    platform: string;
    externalId: string;
  }>,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (candidates.length === 0) return out;

  interface Group {
    kind: "anime" | "manga";
    platform: string;
    field: string;
    ids: Set<number | string>;
  }
  const groups = new Map<string, Group>();
  for (const c of candidates) {
    const key = libraryMappingCandidateKey(c.kind, c.platform, c.externalId);
    if (out.has(key)) continue; // duplicate candidate
    out.set(key, null); // default: no row (also covers unknown platforms)
    const spec =
      c.kind === "manga"
        ? LIBRARY_MAPPING_FIELDS_MANGA[c.platform]
        : LIBRARY_MAPPING_FIELDS[c.platform];
    if (!spec) continue;
    if (c.kind === "anime" && "kind" in spec && spec.kind !== "anime") {
      continue;
    }
    const field = spec.field;
    if (field === "mangabakaId") {
      // String-id column — no integer gate (same as findLibraryMappingId).
      const g = groups.get(`${c.kind}:${c.platform}`) ?? {
        kind: c.kind,
        platform: c.platform,
        field,
        ids: new Set<number | string>(),
      };
      g.ids.add(c.externalId);
      groups.set(`${c.kind}:${c.platform}`, g);
      continue;
    }
    const numeric = Number(c.externalId);
    if (!Number.isInteger(numeric) || numeric <= 0) continue;
    const g = groups.get(`${c.kind}:${c.platform}`) ?? {
      kind: c.kind,
      platform: c.platform,
      field,
      ids: new Set<number | string>(),
    };
    g.ids.add(numeric);
    groups.set(`${c.kind}:${c.platform}`, g);
  }

  for (const g of groups.values()) {
    try {
      // Structurally identical findMany args; the generated delegates are
      // nominal, so cast per call site.
      const args = {
        where: { [g.field]: { in: [...g.ids] } },
        select: { id: true, [g.field]: true },
      };
      const rows = (await (g.kind === "manga"
        ? prisma.mangaMapping.findMany(
            args as Parameters<typeof prisma.mangaMapping.findMany>[0],
          )
        : prisma.animeMapping.findMany(
            args as Parameters<typeof prisma.animeMapping.findMany>[0],
          ))) as Array<{ id: string } & Record<string, unknown>>;
      const byValue = new Map<unknown, string>();
      for (const r of rows) byValue.set(r[g.field], r.id);
      for (const id of g.ids) {
        const hit = byValue.get(id);
        if (hit != null) {
          out.set(
            libraryMappingCandidateKey(g.kind, g.platform, String(id)),
            hit,
          );
        }
      }
    } catch {
      // Mapping table not provisioned in this deployment → title fallback.
    }
  }
  return out;
}
