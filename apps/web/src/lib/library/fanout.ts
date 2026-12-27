// apps/web/src/lib/library/fanout.ts
//
// Push the record OUT: after an accepted update (or a user's conflict
// choice), send the canonical progress to every OTHER platform the title
// exists on for this user. Reuses pushMutation — so credential checks,
// the SyncActivity audit, adapter rate hints and the honest status codes
// all apply per target; one failing provider never stops the rest.
import type {
  AdapterRegistry,
  Platform,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import { pushMutation } from "@/lib/sync-push";

export interface FanoutTarget {
  platform: string;
  httpStatus: number;
  ok: boolean;
  error?: string;
}

export interface FanoutOptions {
  /** Skip this platform (usually the one that just supplied the value). */
  except?: string;
  /** Injected registry for tests (same contract as pushMutation). */
  registry?: AdapterRegistry;
}

/** Build the mutation the canonical record implies for one target. */
export function fanoutMutation(
  entry: {
    id: string;
    kind: string;
    status: string | null;
    episode: number | null;
    chapter: number | null;
    volume: number | null;
    score: number | null;
    progressSource: string;
    updatedAt: Date;
  },
  platform: string,
  externalId: string,
): ProgressMutation {
  const kind: "anime" | "manga" = entry.kind === "manga" ? "manga" : "anime";
  const set: ProgressMutation["set"] = {};
  if (kind === "anime") {
    if (entry.episode != null) set.episode = entry.episode;
  } else {
    if (entry.chapter != null) set.chapter = entry.chapter;
    if (entry.volume != null) set.volume = entry.volume;
  }
  if (entry.status)
    set.status = entry.status as ProgressMutation["set"]["status"];
  if (entry.score != null) set.score = entry.score;

  return {
    id: `fanout:${entry.id}:${platform}:${Date.now()}`,
    platform: platform as Platform,
    externalId,
    kind,
    surface: "web",
    updatedAt: new Date().toISOString(),
    set,
  };
}

/**
 * Fan the canonical record out to every mapped platform except `except`
 * (and except platforms with no external id). Serial — provider rate
 * limits are respected by the adapters' own pacing.
 */
export async function fanOutEntry(
  userId: string,
  entry: Parameters<typeof fanoutMutation>[0] & {
    platformIds: unknown;
  },
  options: FanoutOptions = {},
): Promise<FanoutTarget[]> {
  const ids = entry.platformIds;
  const platformIds: Record<string, string> =
    ids && typeof ids === "object" && !Array.isArray(ids)
      ? Object.fromEntries(
          Object.entries(ids as Record<string, unknown>).map(([k, v]) => [
            k,
            String(v),
          ]),
        )
      : {};

  const results: FanoutTarget[] = [];
  for (const [platform, externalId] of Object.entries(platformIds)) {
    if (platform === options.except) continue;
    if (platform === entry.progressSource && options.except === undefined) {
      // Default: never push a platform's own value back at itself.
      continue;
    }
    const mutation = fanoutMutation(entry, platform, externalId);
    if (Object.keys(mutation.set).length === 0) continue; // nothing to say

    const outcome = await pushMutation(
      userId,
      mutation,
      options.registry !== undefined ? { registry: options.registry } : {},
    );
    results.push({
      platform,
      httpStatus: outcome.httpStatus,
      ok: outcome.ok,
      error: outcome.error,
    });
  }
  return results;
}
