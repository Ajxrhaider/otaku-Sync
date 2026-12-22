// MangaUpdates sync-push adapter — v1 lists/series endpoints.
//
// Contract source: Mihon's MangaUpdatesApi.kt (the reference MU client):
//   GET  /v1/lists/series/{id}          → {list_id, status:{chapter, volume}}
//   POST /v1/lists/series               → body: [{series:{id}, list_id}]        (create)
//   POST /v1/lists/series/update        → body: [{series:{id}, list_id, status}] (update)
// List ids: 0 Reading / 1 Wish / 2 Complete / 3 Unfinished / 4 On Hold
// (MU_LIST_IDS in status-maps.ts). Auth = session JWT from
// PUT /account/login (lib/mangaupdates.ts) + the mandatory identifying
// User-Agent (MU Acceptable Use Policy). MU answers 412 when updates come
// faster than ~5s apart — surfaced as a throttled failure, not a retry loop.
// MU is manga/novels only — anime mutations fail as unsupported-kind.
import type {
  ApplyContext,
  ApplyResult,
  PlatformAdapter,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import {
  MANGAUPDATES_API_BASE,
  getAccessTokenForPush,
  mangaupdatesHeaders,
} from "./mu-credentials";
import {
  derivedCreateStatus,
  fromProviderStatus,
  toProviderStatus,
} from "./status-maps";
import { fail, ok, providerFetch, remoteMutation } from "./http";

interface ListItem {
  list_id?: number;
  status?: { chapter?: number; volume?: number };
}

async function getListItem(
  token: string,
  seriesId: number,
): Promise<ListItem | null> {
  const res = await providerFetch(
    `${MANGAUPDATES_API_BASE}/lists/series/${seriesId}`,
    { headers: mangaupdatesHeaders(token) },
  );
  if (!res.ok) return null;
  const json = res.json as Record<string, unknown> | null;
  // Success = the list item itself ({list_id, status:{…}}); MU error
  // envelopes ({status:"exception", …}) and empty bodies have no numeric
  // list_id — both mean "not on any list" (Mihon treats it the same way).
  if (!json || typeof json !== "object" || typeof json.list_id !== "number") {
    return null;
  }
  return json as ListItem;
}

/**
 * Target MU list id: explicit status wins, else the existing list, else the
 * derived create list (Mihon bind: progress → Reading, else Wish).
 * Pure: exported for unit tests.
 */
export function muListId(
  set: ProgressMutation["set"],
  existing: { list_id?: number } | null,
): number {
  if (set.status) {
    return Number(toProviderStatus("mangaupdates", set.status, "manga"));
  }
  if (typeof existing?.list_id === "number") return existing.list_id;
  return Number(
    toProviderStatus("mangaupdates", derivedCreateStatus(set), "manga"),
  );
}

/**
 * `POST /lists/series/update` array element — preserves the existing read
 * chapter when the mutation only changes status (never rewinds progress).
 * Pure: exported for unit tests.
 */
export function buildMuUpdateBody(
  seriesId: number,
  listId: number,
  set: ProgressMutation["set"],
  existing: {
    list_id?: number;
    status?: { chapter?: number; volume?: number };
  } | null,
): Record<string, unknown> {
  const updateBody: Record<string, unknown> = {
    series: { id: seriesId },
    list_id: listId,
  };
  const statusPayload: Record<string, number> = {};
  if (set.chapter !== undefined) statusPayload.chapter = set.chapter;
  else if (typeof existing?.status?.chapter === "number") {
    statusPayload.chapter = existing.status.chapter;
  }
  if (set.volume !== undefined) statusPayload.volume = set.volume;
  if (Object.keys(statusPayload).length > 0) updateBody.status = statusPayload;
  return updateBody;
}

export const mangaupdatesAdapter: PlatformAdapter = {
  platform: "mangaupdates",
  auth: "session-cookie",
  capabilities: { read: true, write: true, rateLimitPerHour: 60 },

  async getProgress(
    userId: string,
    externalId: string,
  ): Promise<ProgressMutation | null> {
    const token = await getAccessTokenForPush(userId);
    if (!token) return null;
    const seriesId = Number(externalId);
    if (!Number.isInteger(seriesId) || seriesId <= 0) return null;
    const item = await getListItem(token, seriesId);
    if (!item || item.list_id === undefined) return null;
    const status = fromProviderStatus("mangaupdates", String(item.list_id));
    const set: ProgressMutation["set"] = {};
    if (status) set.status = status;
    if (typeof item.status?.chapter === "number")
      set.chapter = item.status.chapter;
    if (typeof item.status?.volume === "number")
      set.volume = item.status.volume;
    if (Object.keys(set).length === 0) return null;
    return remoteMutation("mangaupdates", externalId, "manga", set);
  },

  async applyProgress(
    mutation: ProgressMutation,
    ctx: ApplyContext,
  ): Promise<ApplyResult> {
    if (mutation.kind === "anime") return fail("unsupported-kind");
    const token = await getAccessTokenForPush(ctx.userId);
    if (!token) return fail("not-connected");

    const seriesId = Number(mutation.externalId);
    if (!Number.isInteger(seriesId) || seriesId <= 0)
      return fail("bad-external-id");
    const { set } = mutation;
    if (
      set.status === undefined &&
      set.chapter === undefined &&
      set.volume === undefined
    ) {
      return fail("nothing-to-set");
    }

    const existing = await getListItem(token, seriesId);
    const listId = muListId(set, existing);

    const headers: Record<string, string> = {
      ...(mangaupdatesHeaders(token) as Record<string, string>),
      "Content-Type": "application/json",
    };

    if (!existing) {
      // Create only carries the list — a progress payload needs a follow-up
      // update (Mihon's bind → update sequence).
      const create = await providerFetch(
        `${MANGAUPDATES_API_BASE}/lists/series`,
        {
          method: "POST",
          headers,
          body: [{ series: { id: seriesId }, list_id: listId }],
        },
      );
      if (create.status === 401) return fail("unauthorized");
      if (create.status === 412) return fail("throttled");
      if (!create.ok) {
        console.error(
          "[sync-push] MU create rejected:",
          create.status,
          create.text.slice(0, 300),
        );
        return fail("rejected");
      }
      if (set.chapter === undefined && set.volume === undefined) {
        return ok(String(seriesId));
      }
    }

    const updateBody = buildMuUpdateBody(seriesId, listId, set, existing);

    const update = await providerFetch(
      `${MANGAUPDATES_API_BASE}/lists/series/update`,
      { method: "POST", headers, body: [updateBody] },
    );
    if (update.status === 401) return fail("unauthorized");
    if (update.status === 412) return fail("throttled");
    if (!update.ok) {
      console.error(
        "[sync-push] MU update rejected:",
        update.status,
        update.text.slice(0, 300),
      );
      return fail("rejected");
    }
    return ok(String(seriesId));
  },
};
