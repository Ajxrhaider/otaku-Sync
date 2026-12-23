// apps/web/src/lib/library/importers/http.ts
//
// One fetch wrapper for every full-library import. Three jobs:
//
//   1. RETRY — 429 (honour Retry-After) and 5xx get up to `retries`
//      extra attempts with exponential backoff. AniList's 429 during
//      import died here before; one rate-limit blip must not kill a
//      2643-item run.
//   2. TIMEOUT — every attempt carries its own AbortSignal.timeout so a
//      hung provider can't pin an import for an hour.
//   3. DIAGNOSIS — a final failure throws with METHOD + path + status +
//      the first 200 chars of the RESPONSE BODY. Bodies are where
//      providers explain themselves (Kitsu names the bad query param,
//      MU's 405 lists the allowed methods) — the old messages carried
//      only a status code, which turned every import failure into a
//      guessing game. Tokens live in headers, never in the URL, so the
//      path is safe to print.
import { ImportError } from "./types";
import type { Platform } from "@otaku-sync/sync-core";

export interface ImportFetchOptions {
  /** Extra attempts after the first (default 3). */
  retries?: number;
  /** Per-attempt timeout (default 15s). */
  timeoutMs?: number;
  /** Backoff base in ms — tests shrink it (default 1000). */
  baseDelayMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Origin + path + query, minus any userinfo — safe for error text. */
export function safeUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search}`;
  } catch {
    return url.split("?")[0] ?? url;
  }
}

/** Retry delay: Retry-After (seconds, capped) when present, else expo. */
export function retryDelayMs(
  res: Response,
  attempt: number,
  baseMs: number,
): number {
  const header = res.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, 30_000);
    }
  }
  return baseMs * 2 ** attempt;
}

/**
 * fetch with retry/timeout/diagnostics for import paths. Returns the
 * Response on 2xx (body NOT consumed); throws ImportError otherwise.
 */
export async function importFetch(
  platform: Platform,
  url: string,
  init: RequestInit = {},
  options: ImportFetchOptions = {},
): Promise<Response> {
  const method = init.method ?? "GET";
  const where = safeUrl(url);
  const retries = options.retries ?? 3;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const baseDelayMs = options.baseDelayMs ?? 1_000;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // Network blip / timeout — retry while attempts remain.
      if (attempt < retries) {
        await sleep(baseDelayMs * 2 ** attempt);
        continue;
      }
      const reason = err instanceof Error ? err.message : String(err);
      throw new ImportError(
        platform,
        `${method} ${where} — network error: ${reason.slice(0, 160)}`,
      );
    }

    const retriable = res.status === 429 || res.status >= 500;
    if (retriable && attempt < retries) {
      await sleep(retryDelayMs(res, attempt, baseDelayMs));
      continue;
    }

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ImportError(
        platform,
        `${method} ${where} → ${res.status}${body ? `; ${body.slice(0, 200)}` : ""}`,
      );
    }
    return res;
  }
  // Unreachable — the loop always returns or throws.
  throw new ImportError(platform, `${method} ${where} — retries exhausted`);
}
