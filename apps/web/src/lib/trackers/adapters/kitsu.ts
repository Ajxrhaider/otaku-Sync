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
import { prisma } from "@otaku-sync/db";
import {
  KITSU_API_BASE,
  kitsuExpiryDate,
  refreshKitsuToken,
} from "@/lib/kitsu";
import {
  derivedCreateStatus,
  fromProviderStatus,
  toProviderStatus,
} from "./status-maps";
import { fail, ok, providerFetch, remoteMutation } from "./http";

const JSONAPI = "application/vnd.api+json";

/** Read-through token accessor (mirror of lib/*-refresh.ts helpers). */
async function getValidKitsuToken(userId: string): Promise<string | null> {
  try {
    const credential = await prisma.trackerCredential.findUnique({
      where: { userId_platform: { userId, platform: "kitsu" } },
      select: { access_token: true, refresh_token: true, expires_at: true },
    });
    if (!credential) return null;
    const isExpired =
      new Date(Date.now() + 5 * 60_000) >= new Date(credential.expires_at ?? 0);
    if (!isExpired) return credential.access_token;
    if (!credential.refresh_token) return credential.access_token;
    const tokens = await refreshKitsuToken(credential.refresh_token);
    if (!tokens) return null;
    await prisma.trackerCredential.update({
      where: { userId_platform: { userId, platform: "kitsu" } },
      data: {
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        expires_at: kitsuExpiryDate(tokens),
      },
    });
    return tokens.accessToken;
  } catch (err) {
    console.error("[sync-push] Kitsu token rotation failed:", err);
    return null;
  }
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
