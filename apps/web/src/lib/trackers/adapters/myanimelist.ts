// MyAnimeList sync-push adapter — MAL v2 `PUT /{anime|manga}/{id}/my_list_status`.
//
// Contract source: MALSync `src/_provider/MyAnimeList_api/single.ts`
// `_sync()` — same endpoint, form-urlencoded body, anime vs manga field
// split (num_watched_episodes vs num_chapters_read/num_volumes_read).
// Tokens rotate through lib/mal-refresh.ts (getValidMalToken): the stored
// pair is refreshed when expires_at has passed.
import type {
  ApplyContext,
  ApplyResult,
  PlatformAdapter,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import { getValidMalToken } from "@/lib/mal-refresh";
import {
  derivedCreateStatus,
  fromProviderStatus,
  toProviderStatus,
} from "./status-maps";
import { fail, ok, providerFetch, remoteMutation } from "./http";

const API = "https://api.myanimelist.net/v2";

interface MalListStatus {
  status?: string;
  num_watched_episodes?: number;
  num_chapters_read?: number;
  num_volumes_read?: number;
}

function malType(kind: ProgressMutation["kind"]): "anime" | "manga" {
  return kind === "manga" ? "manga" : "anime";
}

/**
 * Form body for `PUT /{anime|manga}/{id}/my_list_status` — kind-split
 * fields plus the create-safe derived status (MAL rejects a progress-only
 * PUT when the entry doesn't exist yet). Pure: exported for unit tests.
 */
export function buildMalForm(
  set: ProgressMutation["set"],
  kind: ProgressMutation["kind"],
): URLSearchParams {
  const body = new URLSearchParams();
  if (set.status) {
    const status = toProviderStatus("myanimelist", set.status, kind);
    if (status) body.set("status", status);
  }
  if (set.score !== undefined) body.set("score", String(Math.round(set.score))); // MAL: int 0–10
  if (kind === "manga") {
    if (set.chapter !== undefined)
      body.set("num_chapters_read", String(set.chapter));
    if (set.volume !== undefined)
      body.set("num_volumes_read", String(set.volume));
  } else if (set.episode !== undefined) {
    body.set("num_watched_episodes", String(set.episode));
  }
  if (
    !body.has("status") &&
    (body.has("num_watched_episodes") || body.has("num_chapters_read"))
  ) {
    body.set(
      "status",
      toProviderStatus("myanimelist", derivedCreateStatus(set), kind)!,
    );
  }
  return body;
}

export const myanimelistAdapter: PlatformAdapter = {
  platform: "myanimelist",
  auth: "oauth2",
  capabilities: { read: true, write: true, rateLimitPerHour: 60 },

  async getProgress(
    userId: string,
    externalId: string,
  ): Promise<ProgressMutation | null> {
    const token = await getValidMalToken(userId);
    if (!token) return null;
    const id = Number(externalId);
    if (!Number.isInteger(id) || id <= 0) return null;

    // Media id spaces are separate per type — try anime, fall back to manga.
    for (const type of ["anime", "manga"] as const) {
      const res = await providerFetch(
        `${API}/${type}/${id}?fields=my_list_status`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.status === 404) continue;
      if (!res.ok) return null;
      const row = res.json as { my_list_status?: MalListStatus } | null;
      const mls = row?.my_list_status;
      if (!row || !mls) continue; // not on list under this type
      const set: ProgressMutation["set"] = {};
      const status = mls.status
        ? fromProviderStatus("myanimelist", String(mls.status))
        : undefined;
      if (status) set.status = status;
      if (type === "manga") {
        if (typeof mls.num_chapters_read === "number")
          set.chapter = mls.num_chapters_read;
        if (typeof mls.num_volumes_read === "number")
          set.volume = mls.num_volumes_read;
      } else if (typeof mls.num_watched_episodes === "number") {
        set.episode = mls.num_watched_episodes;
      }
      if (Object.keys(set).length === 0) continue;
      return remoteMutation("myanimelist", externalId, type, set);
    }
    return null;
  },

  async applyProgress(
    mutation: ProgressMutation,
    ctx: ApplyContext,
  ): Promise<ApplyResult> {
    const token = await getValidMalToken(ctx.userId);
    if (!token) return fail("not-connected");

    const id = Number(mutation.externalId);
    if (!Number.isInteger(id) || id <= 0) return fail("bad-external-id");

    const { set, kind } = mutation;
    const type = malType(kind);
    const body = buildMalForm(set, kind);
    if ([...body.keys()].length === 0) return fail("nothing-to-set");

    const put = (bearer: string) =>
      providerFetch(`${API}/${type}/${id}/my_list_status`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${bearer}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });
    let res = await put(token);
    if (res.status === 401) {
      // MAL invalidated the token before our expiry clock noticed
      // (revocation, password change, clock skew) — force ONE rotation
      // and retry; a second 401 means the link itself is dead.
      const rotated = await getValidMalToken(ctx.userId, { force: true });
      if (!rotated) return fail("unauthorized");
      res = await put(rotated);
      if (res.status === 401) return fail("unauthorized");
    }
    if (!res.ok) {
      console.error(
        "[sync-push] MAL rejected:",
        res.status,
        res.text.slice(0, 300),
      );
      return fail(res.status === 404 ? "not-found" : "rejected");
    }
    return ok(String(id));
  },
};
