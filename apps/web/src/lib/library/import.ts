// apps/web/src/lib/library/import.ts
//
// Full-library import orchestration: run each requested platform's
// importer serially (provider-friendly), ingest every item, and report a
// per-platform outcome. One platform failing never aborts the others —
// the route echoes which failed and why (operator-safe messages only).
import type { Platform } from "@otaku-sync/sync-core";
import { ImportError, type ImportOutcome } from "./importers/types";
import { LibraryStoreError, ingestItem, loadHierarchyPrefs } from "./store";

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
export async function runImport(
  userId: string,
  options: ImportRunOptions = {},
): Promise<ImportOutcome[]> {
  const requested =
    options.platforms && options.platforms.length > 0
      ? options.platforms
      : IMPORTABLE_PLATFORMS;

  const prefs = await loadHierarchyPrefs(userId);
  const outcomes: ImportOutcome[] = [];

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

    try {
      const items = (await importer.fetchLibrary(userId)) as Parameters<
        typeof ingestItem
      >[1][];
      let ingested = 0;
      let conflicts = 0;
      for (const item of items) {
        try {
          const res = await ingestItem(userId, item, prefs);
          ingested += 1;
          if (res.needsDecision) conflicts += 1;
        } catch (err) {
          if (err instanceof LibraryStoreError) throw err; // storage is down
          console.warn(`[library] ingest failed for ${name}:`, err);
        }
      }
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
  return outcomes;
}
