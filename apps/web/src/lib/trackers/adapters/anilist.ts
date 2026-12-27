// AniList sync-push adapter — GraphQL SaveMediaListEntry.
//
// Contract source: MALSync `src/_provider/AniList/single.ts` `_sync()` —
// same mutation, same enum. Tokens never expire (AniList issues permanent
// bearer tokens), so the stored access_token is used as-is.
// Only the fields the mutation actually sets are declared as GraphQL
// variables: an omitted variable must never reach SaveMediaListEntry as a
// null (null would CLEAR the field).
import type {
  ApplyContext,
  ApplyResult,
  PlatformAdapter,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import { getAccessToken } from "@/lib/trackers";
import { fromProviderStatus, toProviderStatus } from "./status-maps";
import { fail, ok, providerFetch, remoteMutation } from "./http";

const API = "https://graphql.anilist.co";

interface AniListEntry {
  status?: string;
  progress?: number;
  progressVolumes?: number;
  updatedAt?: string;
}

interface GraphqlData {
  Media?: { type?: string; mediaListEntry?: AniListEntry | null };
  SaveMediaListEntry?: { id?: number } | null;
}

async function graphql(
  token: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<{
  status: number;
  data: GraphqlData | null;
  errors?: unknown;
}> {
  const res = await providerFetch(API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: { query, variables },
  });
  const json = res.json as {
    data?: GraphqlData;
    errors?: unknown;
  } | null;
  return { status: res.status, data: json?.data ?? null, errors: json?.errors };
}

/**
 * Build the SaveMediaListEntry mutation for exactly the fields set — an
 * omitted field must never be declared as a GraphQL variable (a missing
 * variable in `variables` behaves as null and would CLEAR the field).
 * Pure: exported for unit tests.
 */
export function buildAnilistPush(
  mediaId: number,
  set: ProgressMutation["set"],
  kind: ProgressMutation["kind"],
): { query: string; variables: Record<string, unknown> } | null {
  const varDecls = ["$mediaId: Int"];
  const args = ["mediaId: $mediaId"];
  const variables: Record<string, unknown> = { mediaId };

  if (set.status) {
    const status = toProviderStatus("anilist", set.status, kind);
    if (status) {
      varDecls.push("$status: MediaListStatus");
      args.push("status: $status");
      variables.status = status;
    }
  }
  const progress = kind === "manga" ? set.chapter : set.episode;
  if (progress !== undefined) {
    varDecls.push("$progress: Int");
    args.push("progress: $progress");
    variables.progress = progress;
  }
  if (kind === "manga" && set.volume !== undefined) {
    varDecls.push("$volumes: Int");
    args.push("progressVolumes: $volumes");
    variables.volumes = set.volume;
  }
  if (set.score !== undefined) {
    // Raw scale pinned to POINT_100 so users with POINT_10/POINT_5 display
    // settings still receive the same value we read back (score(format:
    // POINT_100)).
    varDecls.push("$score: Int");
    args.push("score: $score");
    args.push("scoreRawVariant: POINT_100");
    variables.score = Math.round(set.score * 10);
  }
  if (varDecls.length === 1) return null;

  const query = `mutation (${varDecls.join(", ")}) {
      SaveMediaListEntry (${args.join(", ")}) { id status progress }
    }`;
  return { query, variables };
}

export const anilistAdapter: PlatformAdapter = {
  platform: "anilist",
  auth: "oauth2",
  capabilities: { read: true, write: true, rateLimitPerHour: 90 },

  async getProgress(
    userId: string,
    externalId: string,
  ): Promise<ProgressMutation | null> {
    const token = await getAccessToken(userId, "anilist");
    if (!token) return null;
    const mediaId = Number(externalId);
    if (!Number.isInteger(mediaId) || mediaId <= 0) return null;

    const { data } = await graphql(
      token,
      `
        query ($id: Int) {
          Media(id: $id) {
            type
            mediaListEntry {
              status
              progress
              progressVolumes
              updatedAt
            }
          }
        }
      `,
      { id: mediaId },
    );
    const media = data?.Media;
    if (!media?.mediaListEntry) return null;
    const entry = media.mediaListEntry;
    const kind = media.type === "MANGA" ? "manga" : "anime";
    const status = fromProviderStatus("anilist", String(entry.status ?? ""));
    const set: ProgressMutation["set"] = {};
    if (kind === "manga") {
      if (typeof entry.progress === "number") set.chapter = entry.progress;
      if (typeof entry.progressVolumes === "number")
        set.volume = entry.progressVolumes;
    } else if (typeof entry.progress === "number") {
      set.episode = entry.progress;
    }
    if (status) set.status = status;
    if (Object.keys(set).length === 0) return null;
    return remoteMutation(
      "anilist",
      externalId,
      kind,
      set,
      entry.updatedAt ? new Date(entry.updatedAt).toISOString() : undefined,
    );
  },

  async applyProgress(
    mutation: ProgressMutation,
    ctx: ApplyContext,
  ): Promise<ApplyResult> {
    const token = await getAccessToken(ctx.userId, "anilist");
    if (!token) return fail("not-connected");

    const mediaId = Number(mutation.externalId);
    if (!Number.isInteger(mediaId) || mediaId <= 0)
      return fail("bad-external-id");

    const { set, kind } = mutation;
    const push = buildAnilistPush(mediaId, set, kind);
    if (!push) return fail("nothing-to-set");

    const { status, data, errors } = await graphql(
      token,
      push.query,
      push.variables,
    );
    if (status === 401) return fail("unauthorized");
    if (!data?.SaveMediaListEntry || errors || status >= 400) {
      console.error("[sync-push] AniList rejected:", status, errors);
      return fail("rejected");
    }
    return ok(String(data.SaveMediaListEntry.id ?? mediaId));
  },
};
