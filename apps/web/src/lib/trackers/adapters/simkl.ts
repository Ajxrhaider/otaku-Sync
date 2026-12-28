// Simkl sync-push adapter — sync/add-to-list (status), sync/history
// (episodes) and sync/ratings (score).
//
// Contract source: MALSync `src/_provider/Simkl/single.ts` `_sync()`:
//   * status  → POST /sync/add-to-list  {shows:[{to, ids:{simkl}}]}
//   * episodes → POST /sync/history with the DELTA range, or
//                POST /sync/history/remove when progress goes backwards.
// Ratings (api.simkl.org "Add Ratings" / "Remove Ratings"):
//   * score 1–10 → POST /sync/ratings {anime:[{rating, ids:{simkl}}]}
//   * score 0    → POST /sync/ratings/remove {anime:[{ids:{simkl}}]}
//   * Simkl ACCEPTS out-of-range ratings silently (201 + not_found[]) so
//     values are clamped client-side and responses are inspected.
// The current watched count comes from GET /sync/watchlist (one page, keyed
// by show.ids.simkl) — fetched only when an episode count must be delta'd.
// When the entry carries no watched_episodes_count we can't compute a delta
// — we fall back to an idempotent 1..N history add (Simkl keys episodes by
// number, so re-marking is a no-op) and say so.
// Simkl is anime-only: manga mutations fail honestly as unsupported-kind.
// Tokens: lib/simkl-refresh.ts (7-day access, 180-day refresh).
import type {
  ApplyContext,
  ApplyResult,
  PlatformAdapter,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import { SIMKL_API_BASE, simklHeaders } from "@/lib/simkl";
import { getValidSimklToken } from "@/lib/simkl-refresh";
import {
  derivedCreateStatus,
  fromProviderStatus,
  toProviderStatus,
} from "./status-maps";
import { fail, ok, providerFetch, remoteMutation } from "./http";

interface WatchlistEntry {
  status?: string;
  watched_episodes_count?: number;
  /** Own 1–10 rating when the watchlist view carries it (null unrated). */
  user_rating?: number | null;
  show?: { ids?: { simkl?: number | string } };
}

async function watchlist(token: string): Promise<WatchlistEntry[]> {
  const res = await providerFetch(`${SIMKL_API_BASE}/sync/watchlist`, {
    headers: simklHeaders(token),
  });
  if (!res.ok || !Array.isArray(res.json)) return [];
  return res.json as WatchlistEntry[];
}

function findEntry(
  rows: WatchlistEntry[],
  simklId: number,
): WatchlistEntry | undefined {
  return rows.find((row) => Number(row.show?.ids?.simkl) === simklId);
}

/**
 * Episode numbers to add / remove to move a show from `current` to `target`.
 * `current === null` means the watchlist carried no count: an idempotent
 * full 1..N add for increases (Simkl keys episodes by number, so re-marking
 * is a no-op); decreases are impossible without the count — they come back
 * as an empty delta instead of a guess. Pure: exported for unit tests.
 */
export function episodeDelta(
  current: number | null,
  target: number,
): { add: number[]; remove: number[] } {
  const range = (from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  if (current === null) {
    return { add: target > 0 ? range(1, target) : [], remove: [] };
  }
  if (target > current) return { add: range(current + 1, target), remove: [] };
  if (target < current) return { add: [], remove: range(target + 1, current) };
  return { add: [], remove: [] };
}

/**
 * Canonical score → Simkl rating int. Simkl accepts 1–10 and SILENTLY drops
 * out-of-range values into the response's not_found[] while still answering
 * 201 — so the value is clamped here and the response is inspected below;
 * never trust a 2xx alone. Pure: exported for unit tests.
 */
export function simklRatingValue(score: number): number {
  return Math.min(10, Math.max(1, Math.round(score)));
}

/**
 * POST /sync/ratings body — anime items keyed under `anime[]` (Simkl also
 * accepts shows[] for anime, but the typed field is the documented form).
 * Pure: exported for unit tests.
 */
export function buildSimklRatingBody(
  simklId: number,
  score: number,
): Record<string, unknown> {
  return {
    anime: [{ rating: simklRatingValue(score), ids: { simkl: simklId } }],
  };
}

/**
 * POST /sync/ratings/remove body — same shape minus the rating field; the
 * ids alone identify what to un-rate (score 0 path). Pure: for unit tests.
 */
export function buildSimklRatingRemoveBody(
  simklId: number,
): Record<string, unknown> {
  return { anime: [{ ids: { simkl: simklId } }] };
}

export const simklAdapter: PlatformAdapter = {
  platform: "simkl",
  auth: "oauth2",
  capabilities: { read: true, write: true, rateLimitPerHour: 60 },

  async getProgress(
    userId: string,
    externalId: string,
  ): Promise<ProgressMutation | null> {
    const token = await getValidSimklToken(userId);
    if (!token) return null;
    const simklId = Number(externalId);
    if (!Number.isInteger(simklId) || simklId <= 0) return null;
    const entry = findEntry(await watchlist(token), simklId);
    if (!entry) return null;
    const set: ProgressMutation["set"] = {};
    const status = entry.status
      ? fromProviderStatus("simkl", String(entry.status))
      : undefined;
    if (status) set.status = status;
    if (typeof entry.watched_episodes_count === "number") {
      set.episode = entry.watched_episodes_count;
    }
    if (typeof entry.user_rating === "number" && entry.user_rating >= 1) {
      set.score = entry.user_rating;
    }
    if (Object.keys(set).length === 0) return null;
    return remoteMutation("simkl", externalId, "anime", set);
  },

  async applyProgress(
    mutation: ProgressMutation,
    ctx: ApplyContext,
  ): Promise<ApplyResult> {
    if (mutation.kind === "manga") return fail("unsupported-kind");
    const token = await getValidSimklToken(ctx.userId);
    if (!token) return fail("not-connected");

    const simklId = Number(mutation.externalId);
    if (!Number.isInteger(simklId) || simklId <= 0)
      return fail("bad-external-id");
    const { set } = mutation;
    // Rating intent: >0 sets (1–10), 0 clears via sync/ratings/remove.
    const ratingAction =
      set.score !== undefined && Number.isFinite(set.score)
        ? set.score > 0
          ? ("set" as const)
          : ("clear" as const)
        : null;
    if (
      set.status === undefined &&
      set.episode === undefined &&
      !ratingAction
    ) {
      return fail("nothing-to-set");
    }

    const headers = simklHeaders(token);
    // Watchlist is only needed to compute the episode delta — status-only
    // and rating-only mutations skip the read entirely.
    const entry =
      set.episode !== undefined
        ? findEntry(await watchlist(token), simklId)
        : undefined;

    // 1) Status → add-to-list.
    if (set.status !== undefined) {
      const to =
        toProviderStatus("simkl", set.status, "anime") ??
        toProviderStatus("simkl", derivedCreateStatus(set), "anime")!;
      const res = await providerFetch(`${SIMKL_API_BASE}/sync/add-to-list`, {
        method: "POST",
        headers,
        body: { shows: [{ to, ids: { simkl: simklId } }] },
      });
      if (res.status === 401) return fail("unauthorized");
      if (!res.ok) {
        console.error(
          "[sync-push] Simkl add-to-list rejected:",
          res.status,
          res.text.slice(0, 300),
        );
        return fail("rejected");
      }
    }

    // 2) Episodes → delta via history / history.remove.
    if (set.episode !== undefined) {
      const current =
        typeof entry?.watched_episodes_count === "number"
          ? entry.watched_episodes_count
          : null;
      const { add, remove } = episodeDelta(current, set.episode);

      if (add.length > 0) {
        const res = await providerFetch(`${SIMKL_API_BASE}/sync/history`, {
          method: "POST",
          headers,
          body: {
            shows: [
              {
                ids: { simkl: simklId },
                seasons: [
                  { number: 1, episodes: add.map((number) => ({ number })) },
                ],
              },
            ],
          },
        });
        if (res.status === 401) return fail("unauthorized");
        if (!res.ok) return fail("rejected");
      }
      if (remove.length > 0) {
        const res = await providerFetch(
          `${SIMKL_API_BASE}/sync/history/remove`,
          {
            method: "POST",
            headers,
            body: {
              shows: [
                {
                  ids: { simkl: simklId },
                  seasons: [
                    {
                      number: 1,
                      episodes: remove.map((number) => ({ number })),
                    },
                  ],
                },
              ],
            },
          },
        );
        if (res.status === 401) return fail("unauthorized");
        if (!res.ok) return fail("rejected");
      }
    }

    // 3) Rating → sync/ratings (1–10) or sync/ratings/remove (score 0).
    //    Independent of list state; rating an unlisted title is Simkl's
    //    documented auto-file behavior, not an error here. Simkl answers
    //    201 even when every item was silently dropped, so the response's
    //    not_found[] is inspected — 2xx alone proves nothing.
    if (ratingAction) {
      const res =
        ratingAction === "set"
          ? await providerFetch(`${SIMKL_API_BASE}/sync/ratings`, {
              method: "POST",
              headers,
              body: buildSimklRatingBody(simklId, set.score as number),
            })
          : await providerFetch(`${SIMKL_API_BASE}/sync/ratings/remove`, {
              method: "POST",
              headers,
              body: buildSimklRatingRemoveBody(simklId),
            });
      if (res.status === 401) return fail("unauthorized");
      if (!res.ok) {
        console.error(
          "[sync-push] Simkl rating rejected:",
          res.status,
          res.text.slice(0, 300),
        );
        return fail("rejected");
      }
      const notFound =
        res.json && !Array.isArray(res.json)
          ? ((res.json as Record<string, unknown>).not_found as unknown)
          : undefined;
      const dropped = Array.isArray(notFound)
        ? notFound.some(
            (it) =>
              Number(
                (it as { ids?: { simkl?: number | string } } | null)?.ids
                  ?.simkl,
              ) === simklId,
          )
        : false;
      if (dropped) {
        console.error(
          "[sync-push] Simkl rating not_found:",
          res.text.slice(0, 300),
        );
        return fail("rejected");
      }
    }

    return ok(String(simklId));
  },
};
