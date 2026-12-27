// MangaBaka sync-push adapter — v1 my/library entry (GET → PATCH / POST).
//
// Contract source: MALSync `src/_provider/MangaBaka/single.ts` `_sync()`:
//   PATCH https://api.mangabaka.org/v1/my/library/{seriesId}  (on list)
//   POST  same URL                                            (create)
// with JSON body {progress_chapter, progress_volume?, state?, …}. The URL
// is keyed by SERIES id (our MangaMapping.mangabakaId string). States:
// reading/completed/paused/dropped/plan_to_read (stateToBakaState table).
// Tokens: lib/mangabaka-refresh.ts (retired-token protection included).
// Manga only — anime mutations fail as unsupported-kind.
import type {
  ApplyContext,
  ApplyResult,
  PlatformAdapter,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import { getValidMangabakaToken } from "@/lib/mangabaka-refresh";
import {
  derivedCreateStatus,
  fromProviderStatus,
  toProviderStatus,
} from "./status-maps";
import { fail, ok, providerFetch, remoteMutation } from "./http";

const API = "https://api.mangabaka.org/v1/my/library";

interface BakaEntry {
  progress_chapter?: number;
  progress_volume?: number;
  state?: string;
}

async function getEntry(
  token: string,
  seriesId: string,
): Promise<BakaEntry | null> {
  const res = await providerFetch(`${API}/${seriesId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const json = res.json as BakaEntry | null;
  if (!json || typeof json !== "object") return null;
  return json;
}

export const mangabakaAdapter: PlatformAdapter = {
  platform: "mangabaka",
  auth: "oauth2",
  capabilities: { read: true, write: true, rateLimitPerHour: 60 },

  async getProgress(
    userId: string,
    externalId: string,
  ): Promise<ProgressMutation | null> {
    const token = await getValidMangabakaToken(userId);
    if (!token) return null;
    const entry = await getEntry(token, externalId);
    if (!entry) return null;
    const set: ProgressMutation["set"] = {};
    const status = entry.state
      ? fromProviderStatus("mangabaka", String(entry.state))
      : undefined;
    if (status) set.status = status;
    if (typeof entry.progress_chapter === "number")
      set.chapter = entry.progress_chapter;
    if (typeof entry.progress_volume === "number")
      set.volume = entry.progress_volume;
    if (Object.keys(set).length === 0) return null;
    return remoteMutation("mangabaka", externalId, "manga", set);
  },

  async applyProgress(
    mutation: ProgressMutation,
    ctx: ApplyContext,
  ): Promise<ApplyResult> {
    if (mutation.kind === "anime") return fail("unsupported-kind");
    const token = await getValidMangabakaToken(ctx.userId);
    if (!token) return fail("not-connected");
    if (!mutation.externalId.trim()) return fail("bad-external-id");

    const { set } = mutation;
    const existing = await getEntry(token, mutation.externalId);

    const body: Record<string, unknown> = {};
    if (set.chapter !== undefined) body.progress_chapter = set.chapter;
    if (set.volume !== undefined) body.progress_volume = set.volume;
    if (set.score !== undefined) {
      const rating = Math.round(set.score * 10); // MangaBaka: 0–100, 0 = unrated
      if (rating > 0) body.rating = rating;
    }
    if (set.status !== undefined) {
      const state = toProviderStatus("mangabaka", set.status, "manga");
      if (state) body.state = state;
    }
    if (Object.keys(body).length === 0) return fail("nothing-to-set");
    if (!existing && body.state === undefined) {
      // Creating an entry without a state → derive one (API needs a state
      // to place the series in a list).
      body.state = toProviderStatus(
        "mangabaka",
        derivedCreateStatus(set),
        "manga",
      );
    }

    const headers = { Authorization: `Bearer ${token}` };
    const res = await providerFetch(`${API}/${mutation.externalId}`, {
      method: existing ? "PATCH" : "POST",
      headers,
      body,
    });
    if (res.status === 401) return fail("unauthorized");
    if (!res.ok) {
      console.error(
        "[sync-push] MangaBaka rejected:",
        res.status,
        res.text.slice(0, 300),
      );
      return fail(res.status === 404 ? "not-found" : "rejected");
    }
    return ok(mutation.externalId);
  },
};
