// apps/web/src/lib/library/file-transfer.test.ts
//
// Round-trip and validation coverage for CSV/JSON export + import
// (PR #42): escaping, format detection, field coercion, row skips.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  entriesToCsv,
  entriesToJson,
  entryToRow,
  parseCsv,
  parseImportText,
  rowToImportItem,
  rowsFromText,
  type ExportSource,
} from "./file-transfer.ts";

const sample: ExportSource = {
  kind: "anime",
  title: 'Steins;Gate "The Movie"',
  titleEnglish: "Steins;Gate",
  titleRomaji: "Steins;Gate",
  titleJapanese: "シュタインズ・ゲート",
  status: "completed",
  episode: 24,
  chapter: null,
  volume: null,
  score: 9.5,
  genres: ["Drama", "Sci-Fi"],
  season: "spring",
  year: 2011,
  format: "TV",
  country: "JP",
  isAdult: false,
  coverUrl: "https://cdn.example/sg.jpg",
  platformIds: {
    myanimelist: "9253",
    anilist: "658",
    "anime-planet": "file:anime:stains-gate",
  },
  updatedAt: "2026-12-18T00:00:00.000Z",
};

test("CSV export escapes commas/quotes/newlines and round-trips", () => {
  const tricky: ExportSource = {
    ...sample,
    title: 'Comma, "Quote"\nand newline',
  };
  const csv = entriesToCsv([tricky]);
  const table = parseCsv(csv);
  assert.equal(table.length, 2); // header + 1 row
  const header = table[0];
  const row = table[1];
  assert.equal(header.length, row.length);
  const titleIdx = header.indexOf("title");
  assert.equal(row[titleIdx], 'Comma, "Quote"\nand newline');
  // altIds exports only cross-platform ids (never anime-planet itself)
  const altIdx = header.indexOf("altIds");
  const alt = JSON.parse(row[altIdx]) as Record<string, string>;
  assert.deepEqual(alt, { myanimelist: "9253", anilist: "658" });
});

test("JSON export nativizes genres and altIds", () => {
  const rows = JSON.parse(entriesToJson([sample])) as Array<
    Record<string, unknown>
  >;
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].genres, ["Drama", "Sci-Fi"]);
  assert.deepEqual(rows[0].altIds, { myanimelist: "9253", anilist: "658" });
  assert.equal(rows[0].isAdult, false);
});

test("rowsFromText detects JSON vs CSV (header mapping)", () => {
  const json = rowsFromText(JSON.stringify([{ title: "X", kind: "manga" }]));
  assert.equal(json.format, "json");
  assert.equal(json.rows[0].title, "X");

  const csv = rowsFromText("kind,title\nmanga,Berserk\n\n");
  assert.equal(csv.format, "csv");
  assert.deepEqual(csv.rows, [{ kind: "manga", title: "Berserk" }]);

  assert.throws(() => rowsFromText("[not json"), /Invalid JSON/);
});

test("rowToImportItem builds an anime-planet item with stable externalId", () => {
  const { item, warning } = rowToImportItem(
    {
      kind: "anime",
      title: "Frieren",
      status: "on hold",
      score: "11", // out of range → null
      genres: "Drama|Fantasy",
      year: "2023",
      isAdult: "true",
      altIds: '{"myanimelist":"52991"}',
      updatedAt: "2026-01-01T00:00:00Z",
    },
    0,
  );
  assert.equal(warning, undefined);
  assert.ok(item);
  assert.equal(item.platform, "anime-planet");
  assert.equal(item.externalId, "file:anime:frieren");
  assert.equal(item.status, "paused"); // alias mapping
  assert.equal(item.score, null); // 11 rejected
  assert.deepEqual(item.genres, ["Drama", "Fantasy"]);
  assert.equal(item.year, 2023);
  assert.equal(item.isAdult, true);
  assert.deepEqual(item.altIds, { myanimelist: "52991" });
  assert.equal(item.progressAt, "2026-01-01T00:00:00Z");
});

test("rowToImportItem skips unusable rows with warnings", () => {
  const noTitle = rowToImportItem({ kind: "anime" }, 4);
  assert.equal(noTitle.item, undefined);
  assert.match(noTitle.warning ?? "", /row 5: missing title/);

  const badKind = rowToImportItem({ kind: "novel", title: "X" }, 0);
  assert.equal(badKind.item, undefined);
  assert.match(badKind.warning ?? "", /kind must be/);

  // Warning alongside a usable item (bad altIds must not block the row)
  const soft = rowToImportItem(
    { kind: "manga", title: "Y", altIds: "{broken" },
    1,
  );
  assert.ok(soft.item);
  assert.match(soft.warning ?? "", /altIds/);
});

test("parseImportText: export → parse round-trip keeps the essentials", () => {
  const csv = entriesToCsv([sample]);
  const { items, warnings, format } = parseImportText(csv);
  assert.equal(format, "csv");
  assert.equal(warnings.length, 0);
  assert.equal(items.length, 1);
  const it = items[0];
  assert.equal(it.title, 'Steins;Gate "The Movie"');
  assert.equal(it.kind, "anime");
  assert.equal(it.status, "completed");
  assert.equal(it.score, 9.5);
  assert.deepEqual(it.genres, ["Drama", "Sci-Fi"]);
  assert.equal(it.season, "spring");
  assert.equal(it.format, "TV");
  assert.equal(it.altIds?.myanimelist, "9253");
  assert.equal(it.externalId, "file:anime:steins gate the movie");

  // Same content as JSON parses identically
  const fromJson = parseImportText(entriesToJson([sample]));
  assert.equal(fromJson.items.length, 1);
  assert.equal(fromJson.items[0].score, 9.5);
  assert.equal(fromJson.items[0].externalId, it.externalId);
});

test("entryToRow never exports anime-planet's own id as an altId", () => {
  const row = entryToRow(sample);
  assert.equal(row.altIds.includes("anime-planet"), false);
  assert.equal(row.altIds.includes("file:anime"), false);
});

test("country column: exported, round-tripped, and coerced on import", () => {
  // Export → import round-trip keeps the 2-letter code.
  const { items } = parseImportText(entriesToCsv([sample]));
  assert.equal(items[0]?.country, "JP");

  // Import coercion: lower-case input is upper-cased…
  const lower = rowToImportItem(
    { kind: "manga", title: "Solo Leveling", country: "kr" },
    0,
  );
  assert.equal(lower.item?.country, "KR");
  // …and anything that isn't a 2-letter code imports as null.
  const invalid = rowToImportItem(
    { kind: "manga", title: "X", country: "Kore" },
    0,
  );
  assert.equal(invalid.item?.country, null);
});
