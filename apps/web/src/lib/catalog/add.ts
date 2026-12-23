// apps/web/src/lib/catalog/add.ts
//
// Pure validation for POST /api/library/add — turns the JSON a
// Discover card posts into an ImportedItem the store already knows how
// to ingest (platform "anilist", externalId = the AniList media id).
// Kept free of I/O so the rules are unit-tested: the route is a thin
// wrapper, and a malformed payload can never reach Prisma.
//
// Deliberately NOT trusting the client: every field is re-typed,
// range-checked and length-clamped here, and `status` falls back to
// "planned" — a catalog Add must never arrive claiming progress the
// user didn't ask for.

import { WATCH_STATUSES, type MediaKind } from "@otaku-sync/sync-core";
import type { ImportedItem } from "@/lib/library/importers/types";

export type ParseResult =
  { ok: true; item: ImportedItem } | { ok: false; error: string };

const SEASONS = ["winter", "spring", "summer", "fall"] as const;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

const int = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max
    ? v
    : null;

/** Clamp a title-ish string to `max`, or null when absent/empty. */
function title(v: unknown, max: number): string | null {
  const s = str(v);
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * Validate a catalog-add payload. Returns the ImportedItem ready for
 * `ingestItem(..., { existingBehavior: "keep" })` or a human error.
 * `now` is injectable for deterministic tests.
 */
export function parseCatalogAdd(
  payload: unknown,
  now: () => string = () => new Date().toISOString(),
): ParseResult {
  if (typeof payload !== "object" || payload === null) {
    return { ok: false, error: "Invalid payload" };
  }
  const body = payload as Record<string, unknown>;

  const kind =
    body.kind === "anime" || body.kind === "manga"
      ? (body.kind as MediaKind)
      : null;
  if (!kind) return { ok: false, error: "kind must be anime or manga" };

  const catalog = body.catalog;
  if (typeof catalog !== "object" || catalog === null) {
    return { ok: false, error: "catalog is required" };
  }
  const c = catalog as Record<string, unknown>;

  // AniList media ids are numeric strings — reject anything else so a
  // crafted payload can't point platformIds at an arbitrary key.
  const externalId = str(c.externalId);
  if (!externalId || !/^\d{1,12}$/.test(externalId)) {
    return { ok: false, error: "externalId must be an AniList media id" };
  }

  const mainTitle = title(c.title, 300);
  if (!mainTitle) return { ok: false, error: "title is required" };

  const status =
    typeof body.status === "string" &&
    (WATCH_STATUSES as readonly string[]).includes(body.status)
      ? body.status
      : "planned";

  const season = str(c.season);
  const genresRaw = Array.isArray(c.genres) ? c.genres : [];
  const genres: string[] = [];
  for (const g of genresRaw.slice(0, 25)) {
    const s = str(g);
    if (s && s.length <= 40 && !genres.includes(s)) genres.push(s);
  }

  const cover = str(c.coverUrl);
  const coverUrl =
    cover && cover.length <= 500 && /^https?:\/\//.test(cover) ? cover : null;

  const item: ImportedItem = {
    platform: "anilist",
    externalId,
    kind,
    title: mainTitle,
    titleRomaji: title(c.titleRomaji, 300),
    titleEnglish: title(c.titleEnglish, 300),
    titleJapanese: title(c.titleJapanese, 300),
    status: status as ImportedItem["status"],
    progressAt: now(),
    genres,
    season:
      season && (SEASONS as readonly string[]).includes(season) ? season : null,
    year: int(c.year, 1900, 2100),
    format: title(c.format, 24),
    mediaStatus: title(c.mediaStatus, 24),
    totalEpisodes: int(c.episodes, 0, 100_000),
    totalChapters: int(c.chapters, 0, 100_000),
    coverUrl,
  };

  return { ok: true, item };
}
