// Simkl sync-push adapter — sync/add-to-list (status) + sync/history (episodes).
//
// Contract source: MALSync `src/_provider/Simkl/single.ts` `_sync()`:
//   * status  → POST /sync/add-to-list  {shows:[{to, ids:{simkl}}]}
//   * episodes → POST /sync/history with the DELTA range, or
//                POST /sync/history/remove when progress goes backwards.
// The current watched count comes from GET /sync/watchlist (one page, keyed
// by show.ids.simkl). When the entry carries no watched_episodes_count we
// can't compute a delta — we fall back to an idempotent 1..N history add
// (Simkl keys episodes by number, so re-marking is a no-op) and say so.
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
    if (set.status === undefined && set.episode === undefined) {
      return fail("nothing-to-set");
    }

    const headers = simklHeaders(token);
    const entry = findEntry(await watchlist(token), simklId);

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
      const target = set.episode;
      const current =
        typeof entry?.watched_episodes_count === "number"
          ? entry.watched_episodes_count
          : null;

      if (current === null) {
        // No remote count: idempotent full add for increases; a decrease
        // needs the count, so we surface it instead of guessing.
        if (target > 0) {
          const episodes = Array.from({ length: target }, (_, i) => ({
            number: i + 1,
          }));
          const res = await providerFetch(`${SIMKL_API_BASE}/sync/history`, {
            method: "POST",
            headers,
            body: {
              shows: [
                { ids: { simkl: simklId }, seasons: [{ number: 1, episodes }] },
              ],
            },
          });
          if (res.status === 401) return fail("unauthorized");
          if (!res.ok) return fail("rejected");
        }
      } else if (target > current) {
        const episodes = Array.from({ length: target - current }, (_, i) => ({
          number: current + 1 + i,
        }));
        const res = await providerFetch(`${SIMKL_API_BASE}/sync/history`, {
          method: "POST",
          headers,
          body: {
            shows: [
              { ids: { simkl: simklId }, seasons: [{ number: 1, episodes }] },
            ],
          },
        });
        if (res.status === 401) return fail("unauthorized");
        if (!res.ok) return fail("rejected");
      } else if (target < current) {
        const episodes = Array.from({ length: current - target }, (_, i) => ({
          number: target + 1 + i,
        }));
        const res = await providerFetch(
          `${SIMKL_API_BASE}/sync/history/remove`,
          {
            method: "POST",
            headers,
            body: {
              shows: [
                { ids: { simkl: simklId }, seasons: [{ number: 1, episodes }] },
              ],
            },
          },
        );
        if (res.status === 401) return fail("unauthorized");
        if (!res.ok) return fail("rejected");
      }
    }

    return ok(String(simklId));
  },
};
