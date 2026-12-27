// Kitsu sync-push adapter — JSON:API library-entries (POST create / PATCH update).
//
// Contract source: MALSync `src/_provider/Kitsu/single.ts` `_sync()`:
// existing entry → PATCH /library-entries/{entryId}; missing entry → POST
// /library-entries with media + user relationships. Kitsu issues a 30-day
// access token with a refresh token (lib/kitsu.ts) — rotation mirrors the
// other getValid* refresh helpers.
import type {
  ApplyContext,
  ApplyResult,
  PlatformAdapter,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import { KITSU_API_BASE } from "@/lib/kitsu";
import {
  derivedCreateStatus,
  fromProviderStatus,
  toProviderStatus,
} from "./status-maps";
import { fail, ok, providerFetch, remoteMutation } from "./http";
import { getValidKitsuToken } from "./kitsu-credentials";

const JSONAPI = "application/vnd.api+json";

/**
 * Kitsu rates in whole stars 2–20 (ratingTwenty; 2 = one star). Canonical
 * 0–10 → ×2, clamped into range. Unrated (0) → null: the caller omits the
 * field (Kitsu has no "0 stars"); sub-star scores clamp up to one star.
 * Pure: exported for unit tests.
 */
export function kitsuRatingTwenty(score: number): number | null {
  if (!Number.isFinite(score) || score <= 0) return null;
  return Math.min(20, Math.max(2, Math.round(score * 2)));
}

async function kitsuUserId(token: string): Promise<string | null> {
  const res = await providerFetch(`${KITSU_API_BASE}/users?filter[self]=true`, {
    headers: { Authorization: `Bearer ${token}`, Accept: JSONAPI },
  });
  const rows = (res.json as { data?: Array<{ id?: string }> } | null)?.data;
  return rows?.[0]?.id ?? null;
}

interface KitsuEntry {
  id?: string;
  attributes?: { status?: string; progress?: number; updatedAt?: string };
}

async function findEntry(
  token: string,
  userId: string,
  kind: "anime" | "manga",
  mediaId: number,
): Promise<KitsuEntry | null> {
  const res = await providerFetch(
    `${KITSU_API_BASE}/library-entries?filter[user_id]=${userId}` +
      `&filter[kind]=${kind}&filter[${kind}_id]=${mediaId}&page[limit]=1`,
    { headers: { Authorization: `Bearer ${token}`, Accept: JSONAPI } },
  );
  const rows = (res.json as { data?: KitsuEntry[] } | null)?.data;
  return rows?.[0] ?? null;
}

export const kitsuAdapter: PlatformAdapter = {
  platform: "kitsu",
  auth: "credential",
  capabilities: { read: true, write: true, rateLimitPerHour: 30 },

  async getProgress(
    userId: string,
    externalId: string,
  ): Promise<ProgressMutation | null> {
    const token = await getValidKitsuToken(userId);
    if (!token) return null;
    const mediaId = Number(externalId);
    if (!Number.isInteger(mediaId) || mediaId <= 0) return null;
    const kUserId = await kitsuUserId(token);
    if (!kUserId) return null;

    for (const kind of ["anime", "manga"] as const) {
      const entry = await findEntry(token, kUserId, kind, mediaId);
      const attrs = entry?.attributes;
      if (!entry || !attrs) continue;
      const set: ProgressMutation["set"] = {};
      const status = attrs.status
        ? fromProviderStatus("kitsu", String(attrs.status))
        : undefined;
      if (status) set.status = status;
      if (kind === "manga") {
        if (typeof attrs.progress === "number") set.chapter = attrs.progress;
      } else if (typeof attrs.progress === "number") {
        set.episode = attrs.progress;
      }
      if (Object.keys(set).length === 0) continue;
      return remoteMutation(
        "kitsu",
        externalId,
        kind,
        set,
        attrs.updatedAt ? new Date(attrs.updatedAt).toISOString() : undefined,
      );
    }
    return null;
  },

  async applyProgress(
    mutation: ProgressMutation,
    ctx: ApplyContext,
  ): Promise<ApplyResult> {
    const token = await getValidKitsuToken(ctx.userId);
    if (!token) return fail("not-connected");

    const mediaId = Number(mutation.externalId);
    if (!Number.isInteger(mediaId) || mediaId <= 0)
      return fail("bad-external-id");
    const kind = mutation.kind === "manga" ? "manga" : "anime";
    const { set } = mutation;

    const kUserId = await kitsuUserId(token);
    if (!kUserId) return fail("unauthorized");

    const attributes: Record<string, unknown> = {};
    const progress = kind === "manga" ? set.chapter : set.episode;
    if (progress !== undefined) attributes.progress = progress;
    if (set.score !== undefined) {
      const rating = kitsuRatingTwenty(set.score);
      if (rating !== null) attributes.ratingTwenty = rating;
    }
    if (set.status) {
      const status = toProviderStatus("kitsu", set.status, mutation.kind);
      if (status) attributes.status = status;
    }

    const existing = await findEntry(token, kUserId, kind, mediaId);
    let res;
    if (existing?.id) {
      if (Object.keys(attributes).length === 0) return fail("nothing-to-set");
      res = await providerFetch(
        `${KITSU_API_BASE}/library-entries/${existing.id}`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, Accept: JSONAPI },
          body: {
            data: { type: "library-entries", id: existing.id, attributes },
          },
        },
      );
    } else {
      // Creating an entry requires a status — derive one when absent.
      attributes.status =
        attributes.status ??
        toProviderStatus("kitsu", derivedCreateStatus(set), mutation.kind);
      res = await providerFetch(`${KITSU_API_BASE}/library-entries`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: JSONAPI },
        body: {
          data: {
            type: "library-entries",
            attributes,
            relationships: {
              [kind]: { data: { type: kind, id: String(mediaId) } },
              user: { data: { type: "users", id: kUserId } },
            },
          },
        },
      });
    }

    if (res.status === 401) return fail("unauthorized");
    if (!res.ok) {
      console.error(
        "[sync-push] Kitsu rejected:",
        res.status,
        res.text.slice(0, 300),
      );
      return fail("rejected");
    }
    const remoteId = (res.json as { data?: { id?: string } } | null)?.data?.id;
    return ok(remoteId ?? String(mediaId));
  },
};
