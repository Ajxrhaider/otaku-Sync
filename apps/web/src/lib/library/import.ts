// apps/web/src/lib/library/import.ts
//
// Full-library import orchestration: run each requested platform's
// importer serially (provider-friendly), ingest every item, and report a
// per-platform outcome. One platform failing never aborts the others —
// the route echoes which failed and why (operator-safe messages only).
import type { Platform } from "@otaku-sync/sync-core";
import { ImportError, type ImportOutcome } from "./importers/types";
import { prisma } from "@otaku-sync/db";
import {
  LibraryStoreError,
  ingestItem,
  loadHierarchyPrefs,
  platformIdsOf,
} from "./store";
import {
  finishImportProgress,
  patchImportProgress,
  patchPlatformProgress,
  startImportProgress,
} from "./progress";
import { parseImportText } from "./file-transfer";

import * as anilist from "./importers/anilist";
import * as myanimelist from "./importers/myanimelist";
import * as kitsu from "./importers/kitsu";
import * as shikimori from "./importers/shikimori";
import * as simkl from "./importers/simkl";
import * as mangaupdates from "./importers/mangaupdates";
import * as mangabaka from "./importers/mangabaka";

/** Every platform with a library importer, in hierarchy-friendly order. */
export const IMPORTERS: Partial<
  Record<Platform, { fetchLibrary: (userId: string) => Promise<unknown[]> }>
> = {
  myanimelist,
  anilist,
  shikimori,
  kitsu,
  simkl,
  mangaupdates,
  mangabaka,
};

export const IMPORTABLE_PLATFORMS = Object.keys(IMPORTERS) as Platform[];

export interface ImportRunOptions {
  /** Restrict to these platforms (default: every importer). */
  platforms?: string[];
}

/**
 * Import the user's libraries from the given platforms and merge them
 * into the record. Returns one outcome per requested platform.
 */
/** Thrown by runFileImport for bad input (route maps it to 400). */
export class FileImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileImportError";
  }
}

/**
 * One pass over the user's existing rows → O(1) cross-id lookups for a
 * whole run. Without it every unmatched item re-scanned every row of its
 * kind over the wire (a 2643-item MAL import took 69 min).
 */
async function buildIdIndex(userId: string): Promise<Map<string, string>> {
  const idIndex = new Map<string, string>();
  try {
    const rows = await prisma.libraryEntry.findMany({
      where: { userId },
      select: { id: true, platformIds: true },
    });
    for (const row of rows) {
      for (const [p, id] of Object.entries(platformIdsOf(row))) {
        idIndex.set(`${p}:${id}`, row.id);
      }
    }
  } catch (err) {
    console.warn("[library] id-index build failed (per-item fallback):", err);
  }
  return idIndex;
}

export async function runImport(
  userId: string,
  options: ImportRunOptions = {},
): Promise<ImportOutcome[]> {
  const requested =
    options.platforms && options.platforms.length > 0
      ? options.platforms
      : IMPORTABLE_PLATFORMS;

  const prefs = await loadHierarchyPrefs(userId);
  const idIndex = await buildIdIndex(userId);

  const outcomes: ImportOutcome[] = [];

  // Live counters for the library page's progress bar (in-memory; the
  // route polls GET /api/library/import/progress while this POST runs).
  startImportProgress(userId);
  let itemsTotal = 0;
  let itemsDone = 0;

  for (const name of requested) {
    const importer = IMPORTERS[name as Platform];
    if (!importer) {
      outcomes.push({
        platform: name as Platform,
        fetched: 0,
        ingested: 0,
        conflicts: 0,
        error: "This platform has no library importer",
      });
      continue;
    }

    patchImportProgress(userId, {
      phase: "fetching",
      currentPlatform: name,
    });
    patchPlatformProgress(userId, name, {});
    try {
      const items = (await importer.fetchLibrary(userId)) as Parameters<
        typeof ingestItem
      >[1][];
      itemsTotal += items.length;
      patchPlatformProgress(userId, name, { fetched: items.length });
      patchImportProgress(userId, { phase: "ingesting", itemsTotal });
      let ingested = 0;
      let conflicts = 0;
      for (const item of items) {
        try {
          const res = await ingestItem(userId, item, prefs, { idIndex });
          ingested += 1;
          itemsDone += 1;
          if (res.needsDecision) conflicts += 1;
          if (ingested % 10 === 0) {
            patchImportProgress(userId, { itemsDone });
            patchPlatformProgress(userId, name, { ingested, conflicts });
          }
        } catch (err) {
          if (err instanceof LibraryStoreError) throw err; // storage is down
          console.warn(`[library] ingest failed for ${name}:`, err);
        }
      }
      patchImportProgress(userId, { itemsDone });
      patchPlatformProgress(userId, name, {
        done: true,
        ingested,
        conflicts,
      });
      outcomes.push({
        platform: name as Platform,
        fetched: items.length,
        ingested,
        conflicts,
      });
    } catch (err) {
      outcomes.push({
        platform: name as Platform,
        fetched: 0,
        ingested: 0,
        conflicts: 0,
        error:
          err instanceof ImportError
            ? err.message
            : err instanceof LibraryStoreError
              ? err.message // stale-schema hint vs "storage not available"
              : `Import failed for ${name}`,
      });
      patchPlatformProgress(userId, name, {
        done: true,
        error:
          err instanceof ImportError
            ? err.message
            : err instanceof LibraryStoreError
              ? err.message // stale-schema hint vs "storage not available"
              : `Import failed for ${name}`,
      });
      if (err instanceof LibraryStoreError) {
        // Storage down: stop early, mark remaining platforms skipped.
        for (const rest of requested.slice(outcomes.length)) {
          outcomes.push({
            platform: rest as Platform,
            fetched: 0,
            ingested: 0,
            conflicts: 0,
            error: "Library storage is not available yet",
          });
        }
        break;
      }
    }
  }
  finishImportProgress(userId);
  return outcomes;
}

/**
 * Ingest a user-supplied CSV/JSON file (PR #42 — export/import). Parse
 * errors throw FileImportError BEFORE any DB work (route → 400); storage
 * failures surface as LibraryStoreError (route → 503). Progress rides
 * the same in-memory bar as platform imports under the "file" label.
 */
export async function runFileImport(
  userId: string,
  text: string,
): Promise<{ outcome: ImportOutcome; warnings: string[] }> {
  const { items, warnings } = parseImportText(text); // throws on bad JSON
  if (items.length === 0) {
    throw new FileImportError(
      warnings.length > 0
        ? `No importable rows — ${warnings[0]}`
        : "No importable rows found (need a header + data rows, or a JSON array)",
    );
  }
  if (items.length > 20_000) {
    throw new FileImportError("File has too many rows (20,000 max)");
  }

  const prefs = await loadHierarchyPrefs(userId);
  const idIndex = await buildIdIndex(userId);

  startImportProgress(userId);
  patchImportProgress(userId, {
    phase: "ingesting",
    currentPlatform: "file",
    itemsTotal: items.length,
  });
  patchPlatformProgress(userId, "file", { fetched: items.length });

  let ingested = 0;
  let conflicts = 0;
  try {
    for (const item of items) {
      try {
        const res = await ingestItem(userId, item, prefs, { idIndex });
        ingested += 1;
        if (res.needsDecision) conflicts += 1;
        if (ingested % 10 === 0) {
          patchImportProgress(userId, { itemsDone: ingested });
          patchPlatformProgress(userId, "file", { ingested, conflicts });
        }
      } catch (err) {
        if (err instanceof LibraryStoreError) throw err; // storage is down
        console.warn("[library] file ingest failed:", err);
        warnings.push(`"${item.title}": merge failed (row skipped)`);
      }
    }
    patchImportProgress(userId, { itemsDone: ingested });
    patchPlatformProgress(userId, "file", {
      ingested,
      conflicts,
      done: true,
    });
    return {
      outcome: {
        platform: "anime-planet",
        fetched: items.length,
        ingested,
        conflicts,
      },
      warnings,
    };
  } finally {
    // Always close the bar — even on storage failure — so the UI's
    // poll doesn't spin on a run that will never finish.
    finishImportProgress(userId);
  }
}
