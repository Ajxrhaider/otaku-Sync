// apps/web/src/lib/library/store.ts
//
// The record: match → snapshot → merge → persist. Every write path
// (full import, push scope:"all", the ask-user resolver) goes through
// here so the hierarchy policy has exactly one implementation.
//
// Matching order (see match.ts): rosetta mapping id → the platform's own
// id already stored on an entry (or a cross-id the importer knows, e.g.
// AniList's idMal) → normalized title within the user's kind.
//
// All prisma calls degrade: a deployment without the library tables yet
// surfaces a LibraryStoreError with an operator-safe message (routes
// answer 503), never a raw driver error.
import { prisma } from "@otaku-sync/db";
import type {
  MediaKind,
  Platform,
  ProgressMutation,
  WatchStatus,
} from "@otaku-sync/sync-core";
import { resolveHierarchy } from "@otaku-sync/sync-core";
import { matchKeyFor, normalizeTitle } from "./match";
import { canonicalFrom, mergeSnapshot, type CanonicalRecord } from "./merge";
import type { ImportedItem } from "./importers/types";
import {
  findLibraryMappingId,
  libraryMappingCandidateKey,
} from "@/lib/mapping-resolver";
import { isStaleSchemaError, STALE_SCHEMA_HINT } from "./schema-errors";
import { manamiLookup } from "./title-synonyms";

export class LibraryStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LibraryStoreError";
  }
}

/** Wrap a caught Prisma failure with the right operator guidance. */
function storeError(err: unknown): LibraryStoreError {
  return new LibraryStoreError(
    isStaleSchemaError(err)
      ? STALE_SCHEMA_HINT
      : "Library storage is not available yet",
  );
}

/** Hierarchy prefs for one user, loaded once per request/import batch. */
export interface HierarchyPrefs {
  anime: string[];
  manga: string[];
}

export interface IngestResult {
  entryId: string;
  created: boolean;
  /** The snapshot became the canonical record. */
  adopted: boolean;
  /** Tie the hierarchy couldn't break — the UI asks the user. */
  needsDecision: boolean;
}

/** One LibraryEntry row as ingestItem sees it (full Prisma row). */
export type EntryRow = {
  id: string;
  matchKey: string;
  mappingId: string | null;
  kind: string;
  title: string;
  titleRomaji: string | null;
  titleEnglish: string | null;
  titleJapanese: string | null;
  status: string | null;
  episode: number | null;
  chapter: number | null;
  volume: number | null;
  score: number | null;
  progressSource: string;
  progressAt: Date | null;
  isAdult: boolean;
  needsDecision: boolean;
  customHierarchy: string[];
  genres: string[];
  season: string | null;
  year: number | null;
  format: string | null;
  country: string | null;
  mediaStatus: string | null;
  totalEpisodes: number | null;
  totalChapters: number | null;
  totalVolumes: number | null;
  coverUrl: string | null;
  platformIds: unknown;
  updatedAt: Date;
  createdAt: Date;
};

export function platformIdsOf(row: {
  platformIds: unknown;
}): Record<string, string> {
  const raw = row.platformIds;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v !== null && v !== undefined) out[k] = String(v);
    }
    return out;
  }
  return {};
}

function canonicalOf(row: EntryRow): CanonicalRecord {
  return {
    platform: row.progressSource,
    status: (row.status as WatchStatus | null) ?? null,
    episode: row.episode,
    chapter: row.chapter,
    volume: row.volume,
    score: row.score,
    progressAt: row.progressAt ? row.progressAt.toISOString() : null,
  };
}

/** Load the user's hierarchy preferences (null-safe; missing profile = {}). */
export async function loadHierarchyPrefs(
  userId: string,
): Promise<HierarchyPrefs> {
  try {
    const profile = await prisma.userProfile.findUnique({
      where: { userId },
      select: { animeHierarchy: true, mangaHierarchy: true },
    });
    return {
      anime: profile?.animeHierarchy ?? [],
      manga: profile?.mangaHierarchy ?? [],
    };
  } catch {
    return { anime: [], manga: [] };
  }
}

function effectiveHierarchy(
  kind: MediaKind,
  prefs: HierarchyPrefs,
  entryCustom: readonly string[],
): Platform[] {
  return resolveHierarchy(
    kind,
    kind === "anime" ? prefs.anime : prefs.manga,
    entryCustom && entryCustom.length > 0 ? entryCustom : null,
  );
}

/** All entries for a user with their per-platform states (safe → throws). */
/** Dashboard counters — computed in SQL (counts/groupBy), never ships rows. */
export async function libraryStats(userId: string): Promise<{
  total: number;
  anime: number;
  manga: number;
  active: number;
  completed: number;
  conflicts: number;
}> {
  try {
    const [total, conflicts, byKind, active, completed] = await Promise.all([
      prisma.libraryEntry.count({ where: { userId } }),
      prisma.libraryEntry.count({ where: { userId, needsDecision: true } }),
      prisma.libraryEntry.groupBy({
        by: ["kind"],
        where: { userId },
        _count: { _all: true },
      }),
      prisma.libraryEntry.count({ where: { userId, status: "watching" } }),
      prisma.libraryEntry.count({ where: { userId, status: "completed" } }),
    ]);
    const kindCount = (k: string) =>
      byKind.find((r) => r.kind === k)?._count?._all ?? 0;
    return {
      total,
      anime: kindCount("anime"),
      manga: kindCount("manga"),
      active,
      completed,
      conflicts,
    };
  } catch (err) {
    console.warn("[library] stats failed:", err);
    throw storeError(err);
  }
}

export async function getLibrary(userId: string) {
  try {
    return await prisma.libraryEntry.findMany({
      where: { userId },
      include: { states: true },
      orderBy: { updatedAt: "desc" },
    });
  } catch (err) {
    console.warn("[library] read failed:", err);
    throw storeError(err);
  }
}

/**
 * Find the entry an incoming item belongs to:
 *   1. matchKey (mapping id or normalized title)
 *   2. any stored platform id matching the item's own id or cross-ids
 */
async function findEntryFor(
  userId: string,
  kind: MediaKind,
  matchKey: string,
  platform: string,
  externalId: string,
  altIds: Record<string, string>,
  idIndex?: Map<string, string>,
): Promise<{ id: string } | null> {
  const candidates: Array<[string, string]> = [[platform, externalId]];
  for (const [p, id] of Object.entries(altIds)) candidates.push([p, id]);

  try {
    const byKey = await prisma.libraryEntry.findUnique({
      where: { userId_matchKey: { userId, matchKey } },
      select: { id: true },
    });
    if (byKey) {
      remember(idIndex, candidates, byKey.id);
      return byKey;
    }
  } catch (err) {
    console.warn("[library] match-key lookup failed:", err);
    throw storeError(err);
  }

  // Run-scoped index (import path): O(1) lookups.
  if (idIndex) {
    for (const [p, id] of candidates) {
      const hit = idIndex.get(`${p}:${id}`);
      if (hit) {
        // First time this row is seen under its mapping key — promote
        // matchKey so the NEXT import's findUnique hits and never even
        // reaches this branch (title:… keys are weaker; don't downgrade).
        if (matchKey.startsWith("mapping:")) {
          try {
            await prisma.libraryEntry.updateMany({
              where: { id: hit, matchKey: { not: matchKey } },
              data: { matchKey },
            });
          } catch {
            // Unique conflict (another row owns the key) — harmless.
          }
        }
        remember(idIndex, candidates, hit);
        return { id: hit };
      }
    }
    // Miss is authoritative for platform ids — fall through to the
    // synonym check below (a row may exist under another title of
    // the same work with no shared platform id).
  }

  // Synonym expansion (Manami): the row may live under ANY title of
  // the same work. After the id index so imports pay this indexed
  // query only when platform ids also missed; before the full-kind
  // scan so single-item callers skip the O(rows) fallback.
  if (matchKey.startsWith("title:")) {
    const norm = matchKey.slice("title:".length);
    const group = await manamiLookup(norm);
    if (group) {
      const keys = group.titles
        .filter((t) => t !== norm)
        .map((t) => `title:${t}`);
      if (keys.length > 0) {
        try {
          const bySyn = await prisma.libraryEntry.findFirst({
            where: { userId, kind, matchKey: { in: keys } },
            select: { id: true },
          });
          if (bySyn) {
            remember(idIndex, candidates, bySyn.id);
            return bySyn;
          }
        } catch (err) {
          console.warn("[library] synonym lookup failed:", err);
          throw storeError(err);
        }
      }
    }
  }

  if (idIndex) return null; // indexed run: ids + synonyms both missed

  // Fallback (no index — single-item callers): cross-id scan over the
  // kind, any stored platform id equal to ours or a cross-id.
  const rows = await prisma.libraryEntry.findMany({
    where: { userId, kind },
    select: { id: true, matchKey: true, platformIds: true },
  });
  for (const row of rows) {
    const ids = platformIdsOf(row);
    for (const [p, id] of candidates) {
      if (ids[p] === id) {
        remember(idIndex, candidates, row.id);
        return { id: row.id };
      }
    }
  }
  return null;
}

/** Register discovered id → entry so later items in the run are O(1). */
function remember(
  idIndex: Map<string, string> | undefined,
  candidates: Array<[string, string]>,
  entryId: string,
): void {
  if (!idIndex) return;
  for (const [p, id] of candidates) idIndex.set(`${p}:${id}`, entryId);
}

/**
 * Fill null display/metadata fields from an incoming item. Every check is
 * against the EXISTING row — a patch must never clobber a value the record
 * already holds (first provider to supply a field wins; genres union
 * separately, in the caller).
 */
function fillMissing(
  data: Record<string, unknown>,
  item: ImportedItem,
  row: EntryRow,
): void {
  if (!row.titleEnglish && item.titleEnglish)
    data.titleEnglish = item.titleEnglish;
  if (!row.titleJapanese && item.titleJapanese)
    data.titleJapanese = item.titleJapanese;
  if (!row.titleRomaji && item.titleRomaji) data.titleRomaji = item.titleRomaji;
  if (!row.season && item.season) data.season = item.season;
  if (row.year == null && item.year != null) data.year = item.year;
  if (!row.format && item.format) data.format = item.format;
  if (!row.country && item.country) data.country = item.country;
  if (!row.mediaStatus && item.mediaStatus) data.mediaStatus = item.mediaStatus;
  if (row.totalEpisodes == null && item.totalEpisodes != null)
    data.totalEpisodes = item.totalEpisodes;
  if (row.totalChapters == null && item.totalChapters != null)
    data.totalChapters = item.totalChapters;
  if (row.totalVolumes == null && item.totalVolumes != null)
    data.totalVolumes = item.totalVolumes;
  if (!row.coverUrl && item.coverUrl) data.coverUrl = item.coverUrl;
}

/**
 * Ingest one platform snapshot for a user: match, store the snapshot,
 * merge into the canonical record under the effective hierarchy.
 */
export interface IngestOptions {
  /**
   * What to do when the title is ALREADY in the library.
   *  - "merge" (default): upsert this item's snapshot and re-run the
   *    newest-first merge — the import path.
   *  - "keep": return the existing entry untouched. The catalog Add
   *    flow uses this — a fresh catalog snapshot carries progressAt=now
   *    and would win the newest-first merge, silently clobbering real
   *    progress with "planned".
   */
  existingBehavior?: "merge" | "keep";

  /**
   * Cross-id index for a WHOLE import run: `platform:externalId` →
   * entryId, built once by runImport. With an index, findEntryFor does
   * O(1) map lookups instead of loading every row of the kind over the
   * wire per item (the O(n²) that made a 2643-item import take 69
   * minutes). When provided, a miss means "truly new" — no DB scan.
   * The map is mutated as entries are created so in-batch duplicates
   * dedupe too.
   */
  idIndex?: Map<string, string>;

  /**
   * Bulk-prefetched mapping rows for this import batch (runImport /
   * runFileImport): `kind:platform:externalId` → mappingId|null. When
   * provided, ingestItem skips its per-item findFirst round trips (the
   * pooler RTT dominated a 2,643-title import). Every candidate the item
   * could consult (its own id plus every Manami id) must be in the map.
   */
  prefetchedMappings?: Map<string, string | null>;

  /**
   * Bulk-prefetched entry rows by matchKey for this import batch. A hit
   * replaces the per-item findUnique; a miss still falls through to the
   * platform-id lookup (the entry may exist under another canonical
   * title). Keys already in `batchSeen` bypass the map so an in-batch
   * second ingest of the same work live-reads the first's fresh row —
   * same merge semantics as before.
   */
  prefetchedRows?: Map<string, EntryRow & { id: string }>;

  /** matchKeys already ingested in this batch (see prefetchedRows). */
  batchSeen?: Set<string>;
}

export async function ingestItem(
  userId: string,
  item: ImportedItem,
  prefs: HierarchyPrefs,
  options: IngestOptions = {},
): Promise<IngestResult> {
  const kind = item.kind;
  const altIds = { ...(item.altIds ?? {}) };
  // Manami synonyms/cross-ids: enrich altIds so the id index can match
  // a work we only know by another title's id, and fall back to
  // Manami's ids for rosetta when the item's own id has no mapping.
  const manami = await manamiLookup(item.title);
  if (manami) {
    for (const [p, id] of Object.entries(manami.ids)) {
      if (p !== item.platform && !altIds[p]) altIds[p] = id;
    }
  }
  let mappingId: string | null = null;
  if (options.prefetchedMappings) {
    // Batch-prefetched: every candidate triple was loaded in one round
    // trip per (kind, platform) — consult the map in the same order the
    // per-item path would have queried.
    mappingId =
      options.prefetchedMappings.get(
        libraryMappingCandidateKey(kind, item.platform, item.externalId),
      ) ?? null;
    if (!mappingId && manami) {
      for (const [p, id] of Object.entries(manami.ids)) {
        mappingId =
          options.prefetchedMappings.get(
            libraryMappingCandidateKey(kind, p, id),
          ) ?? null;
        if (mappingId) break;
      }
    }
  } else {
    mappingId = await findLibraryMappingId(
      kind,
      item.platform,
      item.externalId,
    );
    if (!mappingId && manami) {
      for (const [p, id] of Object.entries(manami.ids)) {
        mappingId = await findLibraryMappingId(kind, p, id);
        if (mappingId) break;
      }
    }
  }
  // Canonical title keeps NEW matchKeys stable across synonyms — any
  // known spelling converges on one key; findEntryFor's expansion
  // still finds entries that were created under another spelling.
  const matchKey = matchKeyFor(mappingId, manami?.canonical ?? item.title);

  let row: (EntryRow & { id: string }) | null = null;
  try {
    const prefetchUsable =
      options.prefetchedRows !== undefined && !options.batchSeen?.has(matchKey);
    if (prefetchUsable && options.prefetchedRows) {
      row = options.prefetchedRows.get(matchKey) ?? null;
      // Mark processed so a second item converging on this work (same
      // matchKey via synonyms) live-reads the fresh row instead.
      options.batchSeen?.add(matchKey);
    }
    if (!row) {
      row = (await prisma.libraryEntry.findUnique({
        where: { userId_matchKey: { userId, matchKey } },
      })) as (EntryRow & { id: string }) | null;
      if (!row) {
        const hit = await findEntryFor(
          userId,
          kind,
          matchKey,
          item.platform,
          item.externalId,
          altIds,
          options.idIndex,
        );
        if (hit) {
          row = (await prisma.libraryEntry.findUnique({
            where: { id: hit.id },
          })) as (EntryRow & { id: string }) | null;
        }
      }
    }
  } catch (err) {
    console.warn("[library] match failed:", err);
    throw storeError(err);
  }

  // Adult flag only ever flips ON — a provider saying false must not
  // clear a true from another source or an earlier import.
  if (row && item.isAdult && !row.isAdult) {
    try {
      await prisma.libraryEntry.update({
        where: { id: row.id },
        data: { isAdult: true },
      });
      row = { ...row, isAdult: true };
    } catch {
      // Non-fatal — the flag retries on the next import.
    }
  }

  const snapshot = {
    platform: item.platform as string,
    status: item.status ?? null,
    episode: item.episode ?? null,
    chapter: item.chapter ?? null,
    volume: item.volume ?? null,
    score: item.score ?? null,
    progressAt: item.progressAt ?? null,
  };

  // ── New title: adopt the first snapshot outright ──────────────────────
  if (!row) {
    const canonical = canonicalFrom(snapshot);
    const ids: Record<string, string> = { [item.platform]: item.externalId };
    for (const [p, id] of Object.entries(altIds)) ids[p] = id;
    try {
      const created = await prisma.libraryEntry.create({
        data: {
          userId,
          matchKey,
          mappingId,
          kind,
          title: item.title,
          titleRomaji: item.titleRomaji ?? null,
          titleEnglish: item.titleEnglish ?? null,
          titleJapanese: item.titleJapanese ?? null,
          status: canonical.status,
          episode: canonical.episode,
          chapter: canonical.chapter,
          volume: canonical.volume,
          score: canonical.score,
          progressSource: canonical.platform,
          progressAt: canonical.progressAt
            ? new Date(canonical.progressAt)
            : null,
          genres: item.genres ?? [],
          season: item.season ?? null,
          year: item.year ?? null,
          format: item.format ?? null,
          country: item.country ?? null,
          mediaStatus: item.mediaStatus ?? null,
          totalEpisodes: item.totalEpisodes ?? null,
          totalChapters: item.totalChapters ?? null,
          totalVolumes: item.totalVolumes ?? null,
          coverUrl: item.coverUrl ?? null,
          isAdult: item.isAdult ?? false,
          platformIds: ids,
          states: {
            create: {
              platform: item.platform,
              externalId: item.externalId,
              status: snapshot.status,
              episode: snapshot.episode,
              chapter: snapshot.chapter,
              volume: snapshot.volume,
              score: snapshot.score,
              progressAt: snapshot.progressAt
                ? new Date(snapshot.progressAt)
                : null,
            },
          },
        },
      });
      remember(options.idIndex, Object.entries(ids), created.id);
      return {
        entryId: created.id,
        created: true,
        adopted: true,
        needsDecision: false,
      };
    } catch (err) {
      console.warn("[library] create failed:", err);
      throw storeError(err);
    }
  }

  // Catalog Add "keep": already tracked → report it back with zero
  // mutation (no snapshot upsert, no canonical recompute).
  if (options.existingBehavior === "keep") {
    return {
      entryId: row.id,
      created: false,
      adopted: false,
      needsDecision: false,
    };
  }

  // ── Existing title: upsert the snapshot, then merge ───────────────────
  try {
    await prisma.libraryPlatformState.upsert({
      where: { entryId_platform: { entryId: row.id, platform: item.platform } },
      create: {
        entryId: row.id,
        platform: item.platform,
        externalId: item.externalId,
        status: snapshot.status,
        episode: snapshot.episode,
        chapter: snapshot.chapter,
        volume: snapshot.volume,
        score: snapshot.score,
        progressAt: snapshot.progressAt ? new Date(snapshot.progressAt) : null,
      },
      update: {
        externalId: item.externalId,
        status: snapshot.status,
        episode: snapshot.episode,
        chapter: snapshot.chapter,
        volume: snapshot.volume,
        score: snapshot.score,
        progressAt: snapshot.progressAt ? new Date(snapshot.progressAt) : null,
      },
    });
  } catch (err) {
    console.warn("[library] state upsert failed:", err);
    throw storeError(err);
  }

  const hierarchy = effectiveHierarchy(kind, prefs, row.customHierarchy ?? []);
  const decision = mergeSnapshot(canonicalOf(row), snapshot, hierarchy);

  const ids = platformIdsOf(row);
  ids[item.platform] = item.externalId;
  for (const [p, id] of Object.entries(altIds)) if (!ids[p]) ids[p] = id;

  const updateData: Record<string, unknown> = { platformIds: ids };
  fillMissing(updateData, item, row);
  // Genres accumulate as a union (fillMissing sets them wholesale — merge)
  if (item.genres && item.genres.length > 0) {
    const union = new Set(row.genres ?? []);
    for (const g of item.genres) union.add(g);
    updateData.genres = [...union];
  }

  if (decision.adopt) {
    const canonical = canonicalFrom(snapshot);
    updateData.status = canonical.status;
    updateData.episode = canonical.episode;
    updateData.chapter = canonical.chapter;
    updateData.volume = canonical.volume;
    updateData.score = canonical.score;
    updateData.progressSource = canonical.platform;
    updateData.progressAt = canonical.progressAt
      ? new Date(canonical.progressAt)
      : null;
    updateData.needsDecision = false;
  } else if (decision.needsDecision) {
    updateData.needsDecision = true;
  }

  try {
    await prisma.libraryEntry.update({
      where: { id: row.id },
      data: updateData,
    });
  } catch (err) {
    console.warn("[library] entry update failed:", err);
    throw storeError(err);
  }

  return {
    entryId: row.id,
    created: false,
    adopted: decision.adopt,
    needsDecision: decision.needsDecision,
  };
}

/**
 * Ingest a progress mutation that originated from a push (scope:"all").
 * Title comes from the rosetta mapping when one exists — imports enrich
 * the display names later.
 */
export async function ingestProgress(
  userId: string,
  mutation: ProgressMutation,
  prefs: HierarchyPrefs,
): Promise<IngestResult | null> {
  const numeric = Number(mutation.externalId);
  let title = `${mutation.platform} #${mutation.externalId}`;
  let mappingId: string | null = null;
  if (Number.isInteger(numeric) && numeric > 0) {
    mappingId = await findLibraryMappingId(
      mutation.kind,
      mutation.platform,
      mutation.externalId,
    );
  }
  if (mappingId) {
    try {
      const m =
        mutation.kind === "anime"
          ? await prisma.animeMapping.findUnique({ where: { id: mappingId } })
          : await prisma.mangaMapping.findUnique({ where: { id: mappingId } });
      if (m) {
        title = m.titleEnglish || m.titleRomaji || title;
      }
    } catch {
      // mapping row unreadable — keep the id label
    }
  }

  const item: ImportedItem = {
    platform: mutation.platform,
    externalId: mutation.externalId,
    kind: mutation.kind,
    title,
    status: mutation.set.status ?? null,
    episode: mutation.set.episode ?? null,
    chapter: mutation.set.chapter ?? null,
    volume: mutation.set.volume ?? null,
    score: mutation.set.score ?? null,
    progressAt: mutation.updatedAt,
    altIds: {},
  };
  return ingestItem(userId, item, prefs);
}

/**
 * The ask-user resolution: the user says `platform` is more correct for
 * this entry → pin a per-entry hierarchy with it first, adopt its stored
 * snapshot, clear the flag. Returns the refreshed entry.
 */
export async function applyUserChoice(
  userId: string,
  entryId: string,
  platform: string,
) {
  try {
    const entry = await prisma.libraryEntry.findFirst({
      where: { id: entryId, userId },
      include: { states: true },
    });
    if (!entry) return null;
    const state = entry.states.find((s) => s.platform === platform);
    if (!state) return null;

    const prefs = await loadHierarchyPrefs(userId);
    const current = effectiveHierarchy(
      entry.kind as MediaKind,
      prefs,
      entry.customHierarchy,
    );
    const pinned = [platform, ...current.filter((p) => p !== platform)];

    const updated = await prisma.libraryEntry.update({
      where: { id: entry.id },
      data: {
        customHierarchy: pinned,
        status: state.status,
        episode: state.episode,
        chapter: state.chapter,
        volume: state.volume,
        score: state.score,
        progressSource: state.platform,
        progressAt: state.progressAt,
        needsDecision: false,
      },
      include: { states: true },
    });
    return updated;
  } catch (err) {
    console.warn("[library] resolve failed:", err);
    throw storeError(err);
  }
}

/** Fields a manual edit may touch (kind-checked by the route). */
export interface ManualEdit {
  status?: string;
  episode?: number;
  chapter?: number;
  volume?: number;
  /** 0–10, same scale as imports (stamps progressSource "web"). */
  score?: number;
}

/**
 * Manually correct the record from the UI: overwrite the given canonical
 * fields, stamp `progressSource: "web"` + progressAt = now (so the next
 * import's "newest wins" rule respects the human edit), and clear any
 * pending decision — the user just looked at the data. Returns the
 * refreshed row, or null when the entry isn't theirs.
 */
export async function applyManualEdit(
  userId: string,
  entryId: string,
  set: ManualEdit,
) {
  try {
    const existing = await prisma.libraryEntry.findFirst({
      where: { id: entryId, userId },
      select: { id: true },
    });
    if (!existing) return null;
    return await prisma.libraryEntry.update({
      where: { id: entryId },
      data: {
        ...set,
        progressSource: "web",
        progressAt: new Date(),
        needsDecision: false,
      },
    });
  } catch (err) {
    console.warn("[library] manual edit failed:", err);
    throw storeError(err);
  }
}

/**
 * Remove one title from the record (states cascade in the schema).
 * Returns false when the entry isn't theirs — never leaks existence.
 */
export async function removeEntry(
  userId: string,
  entryId: string,
): Promise<boolean> {
  try {
    const { count } = await prisma.libraryEntry.deleteMany({
      where: { id: entryId, userId },
    });
    return count > 0;
  } catch (err) {
    console.warn("[library] remove failed:", err);
    throw storeError(err);
  }
}

/**
 * Cheap liveness probe for the library tables — powers the /status
 * page's "Library storage" line so a pre-migration deployment says so
 * instead of failing silently in the UI.
 */
export async function probeLibraryStorage(): Promise<boolean> {
  try {
    await prisma.libraryEntry.findFirst({ take: 1, select: { id: true } });
    return true;
  } catch {
    return false;
  }
}

/** Save the user's own hierarchy order for one kind. */
export async function saveHierarchyPrefs(
  userId: string,
  kind: MediaKind,
  order: string[],
): Promise<void> {
  try {
    await prisma.userProfile.upsert({
      where: { userId },
      create: {
        userId,
        ...(kind === "anime"
          ? { animeHierarchy: order }
          : { mangaHierarchy: order }),
      },
      update:
        kind === "anime"
          ? { animeHierarchy: order }
          : { mangaHierarchy: order },
    });
  } catch (err) {
    console.warn("[library] hierarchy save failed:", err);
    throw storeError(err);
  }
}

/** Title normalization re-export for route-level dedupe checks. */
export { normalizeTitle };
