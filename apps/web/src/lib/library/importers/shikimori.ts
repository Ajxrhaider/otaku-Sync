// apps/web/src/lib/library/importers/shikimori.ts
//
// Full-library import from Shikimori: whoami → v2/user_rates for BOTH
// kinds (one request each — the endpoint returns the whole list), then
// metadata in id batches of 100 (`anime?ids=…` / `manga?ids=…`, with
// `ranobe` as the light-novel fallback, exactly like MALSync). Rates carry
// per-item updated_at — the merge engine's recency signal.
import type { MediaKind, Platform } from "@otaku-sync/sync-core";
import { fromProviderStatus } from "@/lib/trackers/adapters/status-maps";
import { getValidShikimoriToken } from "@/lib/shikimori-refresh";
import { SHIKIMORI_API_BASE, SHIKIMORI_USER_AGENT } from "@/lib/shikimori";
import { ImportError, type ImportedItem } from "./types";
import { importFetch } from "./http";

interface Rate {
  target_id: number;
  target_type: "Anime" | "Manga";
  episodes?: number;
  chapters?: number;
  volumes?: number;
  status?: string;
  score?: number;
  updated_at?: string | null;
}

interface Meta {
  id: number;
  name?: string;
  russian?: string;
  english?: string | null;
  japanese?: string | null;
  kind?: string | null; // tv|movie|ova|… / manga|manhwa|light_novel|…
  status?: string | null; // anons|ongoing|released / publishing|complete|…
  episodes?: number | null;
  chapters?: number | null;
  volumes?: number | null;
  genres?: Array<{ name?: string; ru?: string }> | null;
  image?: { original?: string | null } | null;
  aired_at?: string | null; // anime
  released_at?: string | null; // manga
}

async function api<T>(token: string, path: string): Promise<T> {
  // importFetch carries method+path+status+body on failure — the old
  // "responded 404" message didn't say WHICH call (whoami vs rates vs
  // meta) and the body always names the culprit.
  const res = await importFetch("shikimori", `${SHIKIMORI_API_BASE}/${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": SHIKIMORI_USER_AGENT,
      Accept: "application/json",
    },
  });
  return (await res.json()) as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pure: one rate + its metadata → ImportedItem (unit-tested with a fixture). */
export function normalizeRate(
  rate: Rate,
  meta: Meta | undefined,
): ImportedItem {
  const kind: MediaKind = rate.target_type === "Manga" ? "manga" : "anime";
  const status = rate.status
    ? (fromProviderStatus("shikimori", rate.status) ?? null)
    : null;
  const date = meta?.aired_at ?? meta?.released_at ?? null;

  return {
    platform: "shikimori",
    externalId: String(rate.target_id),
    kind,
    title: meta?.english || meta?.name || `#${rate.target_id}`,
    titleRomaji: meta?.name ?? null,
    titleEnglish: meta?.english ?? null,
    titleJapanese: meta?.japanese ?? null,
    status,
    episode: kind === "anime" ? (rate.episodes ?? null) : null,
    chapter: kind === "manga" ? (rate.chapters ?? null) : null,
    volume: kind === "manga" ? (rate.volumes ?? null) : null,
    score: typeof rate.score === "number" && rate.score > 0 ? rate.score : null,
    progressAt: rate.updated_at ?? null,
    genres: (meta?.genres ?? [])
      .map((g) => g.name)
      .filter((n): n is string => Boolean(n)),
    season: null, // Shikimori doesn't expose season; year still filters
    year: date ? Number(date.slice(0, 4)) || null : null,
    format: meta?.kind ?? null,
    mediaStatus: meta?.status ?? null,
    totalEpisodes: meta?.episodes ?? null,
    totalChapters: meta?.chapters ?? null,
    totalVolumes: meta?.volumes ?? null,
    coverUrl: meta?.image?.original ?? null,
  };
}

async function fetchMetaBatch(
  token: string,
  kind: MediaKind,
  ids: number[],
): Promise<Map<number, Meta>> {
  const out = new Map<number, Meta>();
  if (ids.length === 0) return out;
  const path = kind === "anime" ? "anime" : "manga";
  const rows = await api<Meta[]>(
    token,
    `${path}?ids=${ids.join(",")}&limit=100`,
  );
  for (const m of rows) out.set(m.id, m);
  if (kind === "manga") {
    // Light novels live under /ranobe, not /manga (MALSync parity).
    const missing = ids.filter((id) => !out.has(id));
    if (missing.length) {
      const ranobe = await api<Meta[]>(
        token,
        `ranobe?ids=${missing.join(",")}&limit=100`,
      );
      for (const m of ranobe) out.set(m.id, m);
    }
  }
  return out;
}

export async function fetchLibrary(userId: string): Promise<ImportedItem[]> {
  const token = await getValidShikimoriToken(userId);
  if (!token) throw new ImportError("shikimori", "Shikimori is not connected");

  const who = await api<{ id?: number }>(token, "users/whoami");
  const shikiUserId = who.id;
  if (!shikiUserId) {
    throw new ImportError("shikimori", "Shikimori session is no longer valid");
  }

  const out: ImportedItem[] = [];
  for (const target of ["Anime", "Manga"] as const) {
    const kind: MediaKind = target === "Manga" ? "manga" : "anime";
    const rates = await api<Rate[]>(
      token,
      `v2/user_rates?user_id=${shikiUserId}&target_type=${target}`,
    );
    // Metadata in batches of 100, paced (Shikimori asks for restraint).
    for (let i = 0; i < rates.length; i += 100) {
      const batch = rates.slice(i, i + 100);
      const metas = await fetchMetaBatch(
        token,
        kind,
        batch.map((r) => r.target_id),
      );
      for (const rate of batch) {
        out.push(normalizeRate(rate, metas.get(rate.target_id)));
      }
      if (i + 100 < rates.length) await sleep(350);
    }
  }
  return out;
}

export const platform: Platform = "shikimori";
