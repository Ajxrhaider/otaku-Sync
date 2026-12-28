// apps/web/src/lib/library/file-transfer.ts
//
// CSV/JSON export + import for the library (PR #42).
//
// Export: library rows → flat ExportRow → RFC4180 CSV or JSON, built
// client-side from data the page already holds (no server round-trip).
//
// Import: file text → rows → ImportedItem[] under platform
// "anime-planet" (the app's file/manual ingest identity — it is in
// sync-core PLATFORMS). ingestItem matches those to existing rows by
// normalized title, so re-importing your own export updates the same
// entries instead of duplicating them.
//
// Pure module — no fetch, no Prisma — unit-tested.

import type { ImportedItem } from "./importers/types";
import { normalizeTitle } from "./match";

/** Canonical column order for CSV export (also the JSON key order). */
export const CSV_COLUMNS = [
  "kind",
  "title",
  "titleEnglish",
  "titleRomaji",
  "titleJapanese",
  "status",
  "episode",
  "chapter",
  "volume",
  "score",
  "genres",
  "season",
  "year",
  "format",
  "country",
  "isAdult",
  "coverUrl",
  "altIds",
  "updatedAt",
] as const;

/** The subset of a library entry the exporter reads (LibraryEntryJson satisfies it). */
export interface ExportSource {
  kind: string;
  title: string;
  titleEnglish: string | null;
  titleRomaji: string | null;
  titleJapanese: string | null;
  status: string | null;
  episode: number | null;
  chapter: number | null;
  volume: number | null;
  score: number | null;
  genres: string[];
  season: string | null;
  year: number | null;
  format: string | null;
  country: string | null;
  isAdult: boolean;
  coverUrl: string | null;
  platformIds: Record<string, string>;
  updatedAt: string;
}

/** Flat export row: CSV cells are strings; JSON export re-nativizes genres/altIds. */
export interface ExportRow {
  kind: string;
  title: string;
  titleEnglish: string | null;
  titleRomaji: string | null;
  titleJapanese: string | null;
  status: string | null;
  episode: number | null;
  chapter: number | null;
  volume: number | null;
  score: number | null;
  /** Joined with "|". */
  genres: string;
  season: string | null;
  year: number | null;
  format: string | null;
  country: string | null;
  isAdult: boolean;
  coverUrl: string | null;
  /** JSON object of cross-ids (all platforms except anime-planet itself). */
  altIds: string;
  updatedAt: string;
}

/** One entry → its flat export row. */
export function entryToRow(e: ExportSource): ExportRow {
  const alt: Record<string, string> = {};
  for (const [platform, id] of Object.entries(e.platformIds ?? {})) {
    if (platform !== "anime-planet") alt[platform] = id;
  }
  return {
    kind: e.kind,
    title: e.title,
    titleEnglish: e.titleEnglish,
    titleRomaji: e.titleRomaji,
    titleJapanese: e.titleJapanese,
    status: e.status,
    episode: e.episode,
    chapter: e.chapter,
    volume: e.volume,
    score: e.score,
    genres: (e.genres ?? []).join("|"),
    season: e.season,
    year: e.year,
    format: e.format,
    country: e.country,
    isAdult: e.isAdult,
    coverUrl: e.coverUrl,
    altIds: Object.keys(alt).length > 0 ? JSON.stringify(alt) : "",
    updatedAt: e.updatedAt,
  };
}

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Entries → RFC4180 CSV text (header row + one row per entry). */
export function entriesToCsv(entries: ExportSource[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const e of entries) {
    const row = entryToRow(e);
    lines.push(CSV_COLUMNS.map((c) => csvCell(row[c])).join(","));
  }
  return lines.join("\n") + "\n";
}

/** Entries → pretty JSON text (genres as arrays, altIds as objects). */
export function entriesToJson(entries: ExportSource[]): string {
  const rows = entries.map((e) => {
    const row = entryToRow(e);
    let altIds: Record<string, string> = {};
    if (row.altIds) {
      try {
        altIds = JSON.parse(row.altIds) as Record<string, string>;
      } catch {
        altIds = {};
      }
    }
    return { ...row, genres: e.genres ?? [], altIds };
  });
  return JSON.stringify(rows, null, 2) + "\n";
}

/**
 * RFC4180 CSV parser: quoted fields, "" escapes, commas/newlines inside
 * quotes, CRLF or LF line endings, optional UTF-8 BOM.
 */
export function parseCsv(text: string): string[][] {
  let src = text;
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += c;
      i += 1;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (c === "\r") {
      i += 1;
      continue;
    }
    if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
      continue;
    }
    field += c;
    i += 1;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Detect format from the text itself (JSON when it starts with [ or {,
 * otherwise CSV with a header row) and normalize to objects keyed by
 * column name. Throws on malformed JSON so the route can 400.
 */
export function rowsFromText(text: string): {
  rows: Record<string, unknown>[];
  format: "csv" | "json";
} {
  let body = text;
  if (body.charCodeAt(0) === 0xfeff) body = body.slice(1);
  const trimmed = body.trimStart();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(
        `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const arr = Array.isArray(data) ? data : [data];
    const rows = arr.filter(
      (r): r is Record<string, unknown> =>
        typeof r === "object" && r !== null && !Array.isArray(r),
    );
    if (rows.length === 0 && arr.length > 0) {
      throw new Error("JSON must contain row objects");
    }
    return { rows, format: "json" };
  }
  const table = parseCsv(body);
  if (table.length === 0) return { rows: [], format: "csv" };
  const header = table[0].map((h) => h.trim());
  const rows: Record<string, unknown>[] = [];
  for (const line of table.slice(1)) {
    if (line.every((cell) => cell.trim() === "")) continue;
    const row: Record<string, unknown> = {};
    header.forEach((h, i) => {
      if (h) row[h] = line[i] ?? "";
    });
    rows.push(row);
  }
  return { rows, format: "csv" };
}

/** Common spellings (ours + MAL/AniList exports) → the app's WatchStatus. */
const STATUS_ALIASES: Record<string, NonNullable<ImportedItem["status"]>> = {
  planned: "planned",
  ptw: "planned",
  plan_to_watch: "planned",
  "plan to watch": "planned",
  watching: "watching",
  reading: "watching",
  current: "watching",
  completed: "completed",
  paused: "paused",
  onhold: "paused",
  on_hold: "paused",
  "on hold": "paused",
  hold: "paused",
  dropped: "dropped",
};

function asStr(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

function asNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

function asBool(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  const s = asStr(v).toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

function asList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => asStr(x)).filter(Boolean);
  if (typeof v === "string")
    return v
      .split("|")
      .map((x) => x.trim())
      .filter(Boolean);
  return [];
}

function asAltIds(v: unknown): Record<string, string> | undefined {
  let obj: unknown = v;
  if (typeof v === "string" && v.trim()) {
    try {
      obj = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(obj as Record<string, unknown>)) {
    if (val !== null && val !== undefined) out[k] = String(val);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * One CSV/JSON row → an ImportedItem under platform "anime-planet".
 * Returns the item when usable; a warning explains any skip (both may
 * be present, e.g. a row that imports but has bad altIds).
 */
export function rowToImportItem(
  raw: Record<string, unknown>,
  index: number,
): { item?: ImportedItem; warning?: string } {
  const where = `row ${index + 1}`;
  const title = asStr(raw.title);
  if (!title) return { warning: `${where}: missing title` };
  const kindRaw = asStr(raw.kind).toLowerCase();
  if (kindRaw !== "anime" && kindRaw !== "manga") {
    return {
      warning: `${where}: kind must be "anime" or "manga" (got "${kindRaw || "?"}")`,
    };
  }
  const kind = kindRaw as ImportedItem["kind"];

  const statusRaw = asStr(raw.status).toLowerCase();
  const status = STATUS_ALIASES[statusRaw] ?? null;

  let score = asNum(raw.score);
  if (score !== null && (score < 0 || score > 10)) score = null;

  const seasonRaw = asStr(raw.season).toLowerCase();
  const season = ["winter", "spring", "summer", "fall"].includes(seasonRaw)
    ? seasonRaw
    : null;

  let warning: string | undefined;
  const altIdsRaw = raw.altIds;
  let altIds: Record<string, string> | undefined;
  if (
    (typeof altIdsRaw === "string" && altIdsRaw.trim()) ||
    (typeof altIdsRaw === "object" && altIdsRaw !== null)
  ) {
    altIds = asAltIds(altIdsRaw);
    if (!altIds) warning = `${where}: altIds was not usable (left unchanged)`;
  }

  const year = asNum(raw.year);
  // Country of origin: 2-letter ISO codes only (AniList's vocabulary);
  // anything else — "Kore", "South Korea", garbage — imports as null so
  // the subtype refinement never gets a bogus input.
  const countryRaw = asStr(raw.country).toUpperCase();
  const country = /^[A-Z]{2}$/.test(countryRaw) ? countryRaw : null;
  const item: ImportedItem = {
    platform: "anime-planet",
    // Stable per title+kind: re-imports hit the same id-index key.
    externalId: `file:${kind}:${normalizeTitle(title)}`,
    kind,
    title,
    titleEnglish: asStr(raw.titleEnglish) || null,
    titleRomaji: asStr(raw.titleRomaji) || null,
    titleJapanese: asStr(raw.titleJapanese) || null,
    status,
    episode: asNum(raw.episode),
    chapter: asNum(raw.chapter),
    volume: asNum(raw.volume),
    score,
    progressAt: asStr(raw.progressAt) || asStr(raw.updatedAt) || null,
    isAdult: asBool(raw.isAdult),
    genres: asList(raw.genres),
    season,
    year: year === null ? null : Math.trunc(year),
    format: asStr(raw.format) || null,
    country,
    coverUrl: asStr(raw.coverUrl) || null,
    altIds,
  };
  return { item, warning };
}

/** Parse a whole CSV/JSON file into ingestible items plus row warnings. */
export function parseImportText(text: string): {
  items: ImportedItem[];
  warnings: string[];
  format: "csv" | "json";
} {
  const { rows, format } = rowsFromText(text);
  const items: ImportedItem[] = [];
  const warnings: string[] = [];
  rows.forEach((raw, i) => {
    const { item, warning } = rowToImportItem(raw, i);
    if (warning) warnings.push(warning);
    if (item) items.push(item);
  });
  return { items, warnings, format };
}
