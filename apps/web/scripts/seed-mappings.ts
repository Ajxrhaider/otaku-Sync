// apps/web/scripts/seed-mappings.ts
//
// One-shot seeder: downloads the anime-offline-database (Manami project)
// release JSON and bulk-inserts id mappings into `anime_mappings`.
//
// Run with DATABASE_URL set:  npx tsx scripts/seed-mappings.ts
//
// Safety notes:
//   * Rows are inserted with parameterized queries ($1, $2, …) — external
//     JSON titles/URLs are never concatenated into SQL (the previous
//     string-built VALUES clause was an injection/quote-break hazard).
//   * ON CONFLICT (mal_id) DO NOTHING keeps re-runs idempotent.
import { Pool } from "@neondatabase/serverless";

// Official release asset (mirrors the latest stable branch).
const AOD_URL =
  "https://github.com/manami-project/anime-offline-database/releases/latest/download/anime-offline-database-minified.json";

// Shape of each entry we consume from the release JSON.
interface AODEntry {
  title: string;
  picture: string;
  sources: string[];
}

// One row destined for anime_mappings (mirrors the table's columns).
interface SeedRow {
  title: string;
  picture: string;
  mal_id: number | null;
  anilist_id: number | null;
  anidb_id: number | null;
  kitsu_id: number | null;
  simkl_id: number | null;
}

/** Parse a trailing numeric id from a profile URL, or null when absent. */
function idFromUrl(url: string, needle: string): number | null {
  if (!url.includes(needle)) return null;
  const tail = url.split("/").pop() ?? "";
  const id = parseInt(tail, 10);
  return Number.isInteger(id) ? id : null;
}

async function main() {
  console.log("🚀 Initializing connection to Neon Database...");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  try {
    console.log("🌐 Downloading Manami Database from the GitHub release...");
    const response = await fetch(AOD_URL);

    if (!response.ok) {
      throw new Error(
        `Server returned HTTP ${response.status}: ${response.statusText}`,
      );
    }

    const data = await response.json();
    const animeList: AODEntry[] = data.data;

    console.log(
      `✨ Successfully parsed ${animeList.length} anime entries. Processing mappings...`,
    );

    const values: SeedRow[] = [];

    for (const anime of animeList) {
      const mal_id = idFromUrl(
        anime.sources.find((s) => s.includes("myanimelist.net/anime/")) ?? "",
        "myanimelist.net/anime/",
      );
      const anilist_id = idFromUrl(
        anime.sources.find((s) => s.includes("anilist.co/anime/")) ?? "",
        "anilist.co/anime/",
      );
      const anidb_id = idFromUrl(
        anime.sources.find((s) => s.includes("anidb.net/anime/")) ?? "",
        "anidb.net/anime/",
      );
      const kitsu_id = idFromUrl(
        anime.sources.find(
          (s) =>
            s.includes("kitsu.io/anime/") || s.includes("kitsu.app/anime/"),
        ) ?? "",
        "kitsu.io/anime/",
      );
      const simkl_id = idFromUrl(
        anime.sources.find((s) => s.includes("simkl.com/anime/")) ?? "",
        "simkl.com/anime/",
      );

      // Keep only entries that map to at least one core tracker.
      if (mal_id || anilist_id || anidb_id) {
        values.push({
          title: anime.title,
          picture: anime.picture,
          mal_id,
          anilist_id,
          anidb_id,
          kitsu_id,
          simkl_id,
        });
      }
    }

    console.log(
      `📦 Found ${values.length} trackable entries. Bulk inserting into Neon...`,
    );

    const BATCH_SIZE = 1000;
    const COLUMNS = 7; // title, picture, mal_id, anilist_id, anidb_id, kitsu_id, simkl_id

    for (let i = 0; i < values.length; i += BATCH_SIZE) {
      const batch = values.slice(i, i + BATCH_SIZE);

      // Build a flat parameter list: ($1,$2,…),($8,$9,…) …
      const placeholders: string[] = [];
      const params: (string | number | null)[] = [];
      for (const row of batch) {
        const base = params.length;
        placeholders.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`,
        );
        params.push(
          row.title,
          row.picture,
          row.mal_id,
          row.anilist_id,
          row.anidb_id,
          row.kitsu_id,
          row.simkl_id,
        );
      }
      void COLUMNS; // documentation of the row width (placeholders above)

      const query = `
        INSERT INTO anime_mappings (title, picture, mal_id, anilist_id, anidb_id, kitsu_id, simkl_id)
        VALUES ${placeholders.join(",")}
        ON CONFLICT (mal_id) DO NOTHING;
      `;

      await pool.query(query, params);
      console.log(
        `✅ Seeded batch ${i / BATCH_SIZE + 1} of ${Math.ceil(values.length / BATCH_SIZE)}`,
      );
    }

    console.log(
      "🎉 All data loaded successfully! The core mapping index is warm.",
    );
  } catch (err) {
    console.error("❌ Seeder script failed catastrophically:", err);
    process.exitCode = 1;
  } finally {
    await pool.end();
    process.exit(process.exitCode ?? 0);
  }
}

main();
