// Shikimori sync-push adapter — v2 user_rates (GET → POST create / PUT update).
//
// Contract source: MALSync `src/_provider/Shikimori/single.ts` `_sync()`:
// on-list → `PUT v2/user_rates/{rateId}` with a `user_rate` wrapper; missing
// entry → `POST v2/user_rates`. The existing rate object is spread into the
// PUT body so a progress-only mutation never clobbers the site's status/score
// (same "send the full local state back" shape MALSync uses).
// Tokens: lib/shikimori-refresh.ts (1-day access tokens, always rotated).
import type {
  ApplyContext,
  ApplyResult,
  PlatformAdapter,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import { getValidShikimoriToken } from "@/lib/shikimori-refresh";
import {
  derivedCreateStatus,
  fromProviderStatus,
  toProviderStatus,
} from "./status-maps";
import { fail, ok, providerFetch, remoteMutation } from "./http";

const API = "https://shikimori.one/api";

type TargetType = "Anime" | "Manga";

interface ShikiRate {
  id?: number;
  status?: string;
  episodes?: number;
  chapters?: number;
  volumes?: number;
  updated_at?: string;
  [key: string]: unknown;
}

async function shikimoriUserId(token: string): Promise<number | null> {
  const res = await providerFetch(`${API}/users/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const id = (res.json as { id?: number } | null)?.id;
  return typeof id === "number" ? id : null;
}

async function getRate(
  token: string,
  userId: number,
  mediaId: number,
  targetType: TargetType,
): Promise<ShikiRate | null> {
  const res = await providerFetch(
    `${API}/v2/user_rates?target_id=${mediaId}&user_id=${userId}&target_type=${targetType}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return null;
  const rows = res.json as ShikiRate[] | null;
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

export function progressOverrides(
  mutation: ProgressMutation,
): Record<string, unknown> {
  const { set, kind } = mutation;
  const out: Record<string, unknown> = {};
  if (set.status) {
    const status = toProviderStatus("shikimori", set.status, kind);
    if (status) out.status = status;
  }
  if (kind === "manga") {
    if (set.chapter !== undefined) out.chapters = set.chapter;
    if (set.volume !== undefined) out.volumes = set.volume;
  } else if (set.episode !== undefined) {
    out.episodes = set.episode;
  }
  if (set.score !== undefined) out.score = Math.round(set.score); // Shikimori user_rate: int 0–10
  return out;
}

export const shikimoriAdapter: PlatformAdapter = {
  platform: "shikimori",
  auth: "oauth2",
  capabilities: { read: true, write: true, rateLimitPerHour: 30 },

  async getProgress(
    userId: string,
    externalId: string,
  ): Promise<ProgressMutation | null> {
    const token = await getValidShikimoriToken(userId);
    if (!token) return null;
    const mediaId = Number(externalId);
    if (!Number.isInteger(mediaId) || mediaId <= 0) return null;
    const sUserId = await shikimoriUserId(token);
    if (!sUserId) return null;

    // Rate id spaces are per target-type — probe anime, then manga.
    for (const targetType of ["Anime", "Manga"] as const) {
      const rate = await getRate(token, sUserId, mediaId, targetType);
      if (!rate) continue;
      const kind = targetType === "Manga" ? "manga" : "anime";
      const set: ProgressMutation["set"] = {};
      const status = rate.status
        ? fromProviderStatus("shikimori", String(rate.status))
        : undefined;
      if (status) set.status = status;
      if (kind === "manga") {
        if (typeof rate.chapters === "number") set.chapter = rate.chapters;
        if (typeof rate.volumes === "number") set.volume = rate.volumes;
      } else if (typeof rate.episodes === "number") {
        set.episode = rate.episodes;
      }
      if (Object.keys(set).length === 0) continue;
      return remoteMutation(
        "shikimori",
        externalId,
        kind,
        set,
        rate.updated_at ? new Date(rate.updated_at).toISOString() : undefined,
      );
    }
    return null;
  },

  async applyProgress(
    mutation: ProgressMutation,
    ctx: ApplyContext,
  ): Promise<ApplyResult> {
    const token = await getValidShikimoriToken(ctx.userId);
    if (!token) return fail("not-connected");

    const mediaId = Number(mutation.externalId);
    if (!Number.isInteger(mediaId) || mediaId <= 0)
      return fail("bad-external-id");
    const targetType: TargetType =
      mutation.kind === "manga" ? "Manga" : "Anime";

    const sUserId = await shikimoriUserId(token);
    if (!sUserId) return fail("unauthorized");

    const existing = await getRate(token, sUserId, mediaId, targetType);
    const overrides = progressOverrides(mutation);

    let res;
    if (existing) {
      if (Object.keys(overrides).length === 0) return fail("nothing-to-set");
      res = await providerFetch(`${API}/v2/user_rates/${existing.id}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}` },
        body: { user_rate: { ...existing, ...overrides } },
      });
    } else {
      const body = {
        user_rate: {
          user_id: sUserId,
          target_id: mediaId,
          target_type: targetType,
          status:
            (overrides.status as string | undefined) ??
            toProviderStatus(
              "shikimori",
              derivedCreateStatus(mutation.set),
              mutation.kind,
            ),
          ...overrides,
        },
      };
      res = await providerFetch(`${API}/v2/user_rates`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body,
      });
    }

    if (res.status === 401) return fail("unauthorized");
    if (!res.ok) {
      console.error(
        "[sync-push] Shikimori rejected:",
        res.status,
        res.text.slice(0, 300),
      );
      return fail(res.status === 404 ? "not-found" : "rejected");
    }
    const remoteId =
      (res.json as { id?: number } | null)?.id ?? existing?.id ?? mediaId;
    return ok(String(remoteId));
  },
};
