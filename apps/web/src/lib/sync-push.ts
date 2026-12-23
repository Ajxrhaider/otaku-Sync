// apps/web/src/lib/sync-push.ts
//
// The sync-push dispatcher: validate → resolve adapter → apply → audit.
// One entry point for every surface that writes progress to a tracker
// (POST /api/sync/push today; the offline-queue flush will call the same
// function). Platform specifics live entirely in the adapters — this
// module owns only the cross-cutting behaviour:
//   * honest 501 for platforms without an adapter (anidb / anime-planet)
//   * 403 when the user has no stored credential for the platform
//   * best-effort SyncActivity audit row (PUSHED_UPDATE / FAILED_UPDATE)
//   * error strings that are safe to echo (providers' bodies are logged,
//     never returned — same rule as the legacy /api/sync route)
import { registry as defaultRegistry } from "@otaku-sync/sync-core";
import type {
  AdapterRegistry,
  ApplyResult,
  ProgressMutation,
} from "@otaku-sync/sync-core";
import { prisma } from "@otaku-sync/db";
import { shortReason } from "@/lib/auth-tables";
import { findAnimeMappingByPlatform } from "@/lib/mapping-resolver";
import { registerAppAdapters } from "@/lib/trackers/adapters";

export interface PushOutcome {
  /** HTTP status the route should answer with. */
  httpStatus: number;
  ok: boolean;
  /** Safe-to-echo error string (undefined on success). */
  error?: string;
  result?: ApplyResult;
}

export interface PushOptions {
  /**
   * Registry to dispatch against. Defaults to sync-core's shared registry
   * (after registerAppAdapters). Tests inject a fresh AdapterRegistry with
   * fakes so the status contract can be exercised without credentials.
   */
  registry?: AdapterRegistry;
  /**
   * Record the SyncActivity audit row (default true). Tests disable it:
   * the audit is best-effort by contract and must never be on the path
   * that determines the outcome — or a unit test's event loop.
   */
  audit?: boolean;
}

/** Human label for the audit feed: mapped title when we have one. */
async function resolveTitle(mutation: ProgressMutation): Promise<string> {
  const numeric = Number(mutation.externalId);
  if (Number.isInteger(numeric) && numeric > 0) {
    try {
      const mapping = await findAnimeMappingByPlatform(
        mutation.platform,
        numeric,
      );
      if (mapping?.title) return mapping.title;
    } catch {
      // Mapping store unreachable — fall through to the id label.
    }
  }
  return `${mutation.platform} #${mutation.externalId}`;
}

/**
 * Push one validated mutation to its platform on behalf of `userId`.
 * Never throws: provider/network failures come back as a 502 outcome with
 * an operator-safe error string.
 */
export async function pushMutation(
  userId: string,
  mutation: ProgressMutation,
  options: PushOptions = {},
): Promise<PushOutcome> {
  let active = options.registry;
  if (!active) {
    registerAppAdapters();
    active = defaultRegistry;
  }

  if (!active.has(mutation.platform)) {
    return {
      httpStatus: 501,
      ok: false,
      error: `No sync adapter for "${mutation.platform}" yet — that platform is documented as blocked.`,
    };
  }
  const adapter = active.get(mutation.platform);
  if (!adapter.capabilities.write) {
    return {
      httpStatus: 501,
      ok: false,
      error: `"${mutation.platform}" is read-only.`,
    };
  }

  let result: ApplyResult;
  try {
    result = await adapter.applyProgress(mutation, { userId });
  } catch (err) {
    console.error(`[sync-push] ${mutation.platform} adapter threw:`, err);
    result = {
      ok: false,
      appliedAt: new Date().toISOString(),
      error: "adapter-failed",
    };
  }

  // Audit feed — best-effort; a missing table never fails the push.
  if (options.audit !== false) {
    const to =
      mutation.set.episode ?? mutation.set.chapter ?? mutation.set.volume ?? 0;
    try {
      await prisma.syncActivity.create({
        data: {
          userId,
          title: await resolveTitle(mutation),
          platform: mutation.platform,
          action: result.ok ? "PUSHED_UPDATE" : "FAILED_UPDATE",
          fromEpisode: to > 0 ? to - 1 : 0,
          toEpisode: to,
        },
      });
    } catch (err) {
      // Best-effort audit — ONE compact line, never a stack dump. A
      // DB-less run used to print the full PrismaClientKnownRequestError
      // (40+ lines) per assertion and drowned every real signal in test
      // output. Tests hit the module's localhost mock URL by design, so
      // stay quiet there entirely; dev/prod keep the one-liner with the
      // diagnostic fragment (host/TLS/auth) from shortReason.
      const inTests =
        Boolean(process.env.NODE_TEST_CONTEXT) ||
        process.env.npm_lifecycle_event === "test";
      if (!inTests) {
        console.warn(
          `[sync-push] activity audit skipped: ${shortReason(err) ?? "database unavailable"}`,
        );
      }
    }
  }

  if (result.ok) return { httpStatus: 200, ok: true, result };
  switch (result.error) {
    case "not-connected":
      return {
        httpStatus: 403,
        ok: false,
        error: `${adapter.platform} account not connected`,
        result,
      };
    case "unsupported-kind":
      return {
        httpStatus: 400,
        ok: false,
        error: `${adapter.platform} does not track this media kind`,
        result,
      };
    case "bad-external-id":
      return {
        httpStatus: 400,
        ok: false,
        error: "Invalid platform media id",
        result,
      };
    case "nothing-to-set":
      return {
        httpStatus: 400,
        ok: false,
        error: "Mutation sets no fields",
        result,
      };
    case "throttled":
      return {
        httpStatus: 429,
        ok: false,
        error: `${adapter.platform} throttled updates — retry shortly`,
        result,
      };
    case "not-found":
      return {
        httpStatus: 404,
        ok: false,
        error: "Media not found on that platform",
        result,
      };
    case "unauthorized":
      return {
        httpStatus: 403,
        ok: false,
        error: `${adapter.platform} rejected the stored token — reconnect required`,
        result,
      };
    default:
      console.error(
        `[sync-push] ${mutation.platform} rejected the update:`,
        result.error,
      );
      return {
        httpStatus: 502,
        ok: false,
        error: `${adapter.platform} rejected the progress update`,
        result,
      };
  }
}
