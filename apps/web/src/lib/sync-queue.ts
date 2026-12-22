// apps/web/src/lib/sync-queue.ts
//
// In-memory offline sync queue (server side), shared between the
// /api/sync/queue route handler and the dashboard's server component
// (which reads the initial resolved view). Hanging the store off globalThis
// keeps it stable across dev-server HMR module reloads.
//
// STORAGE CONTRACT: process memory only — resets on restart and is
// per-instance on serverless. This is intentional for the demo/dev tool;
// production will back the queue with a Postgres table (planned name:
// sync_queue) so it survives restarts and scales across instances.
import {
  resolveConflicts,
  type MediaKind,
  type ProgressMutation,
  type ResolvedProgress,
} from "@otaku-sync/sync-core";

// Cap the per-user queue so the demo tool can't balloon memory.
export const MAX_QUEUE_PER_USER = 500;

// Survive dev-server HMR module resets by hanging the store off globalThis.
const globalStore = globalThis as unknown as {
  __otakuSyncQueue?: Map<string, ProgressMutation[]>;
};
const queueStore: Map<string, ProgressMutation[]> =
  (globalStore.__otakuSyncQueue ??= new Map());

/** Current queue for a user (created on first write). */
function queueFor(userId: string): ProgressMutation[] {
  let queue = queueStore.get(userId);
  if (!queue) {
    queue = [];
    queueStore.set(userId, queue);
  }
  return queue;
}

/** Number of queued mutations for a user. */
export function queueLength(userId: string): number {
  return queueFor(userId).length;
}

/** Resolved (per-field, timestamp-merged) view of a user's queue. */
export function listResolved(userId: string): ResolvedProgress[] {
  return resolveConflicts(queueFor(userId));
}

/**
 * Queue a mutation. Idempotent by mutation id: re-submitting the same id
 * replaces the stored entry instead of piling up duplicates (mirrors how a
 * real offline queue re-flushes). Returns false when the queue is full.
 */
export function enqueue(userId: string, mutation: ProgressMutation): boolean {
  const queue = queueFor(userId);
  const existingIndex = queue.findIndex((m) => m.id === mutation.id);
  if (existingIndex >= 0) {
    queue[existingIndex] = mutation;
    return true;
  }
  if (queue.length >= MAX_QUEUE_PER_USER) return false;
  queue.push(mutation);
  return true;
}

/** Drop every queued mutation for a user. */
export function clearQueue(userId: string): void {
  queueStore.delete(userId);
}

/**
 * Remove every queued mutation for one title (platform + externalId +
 * kind) — used by the flush endpoint after the merged state for that
 * title was pushed successfully. Returns how many entries were dropped.
 */
export function removeGroup(
  userId: string,
  platform: string,
  externalId: string,
  kind: MediaKind,
): number {
  const queue = queueFor(userId);
  const before = queue.length;
  for (let i = queue.length - 1; i >= 0; i--) {
    const m = queue[i];
    if (
      m.platform === platform &&
      m.externalId === externalId &&
      m.kind === kind
    ) {
      queue.splice(i, 1);
    }
  }
  return before - queue.length;
}

/**
 * Flush plan: turn the resolved (per-field merged) view into one final
 * mutation per title — the smallest set of provider writes that lands
 * exactly the reconciled state. Pure: same input → same output, so the
 * endpoint stays a thin wrapper and unit tests pin the shape.
 */
export function flushPlan(
  resolved: readonly ResolvedProgress[],
  now: string,
): ProgressMutation[] {
  const out: ProgressMutation[] = [];
  for (const r of resolved) {
    if (Object.keys(r.values).length === 0) continue;
    out.push({
      id: `flush:${r.platform}:${r.externalId}:${r.kind}:${now}`,
      platform: r.platform,
      externalId: r.externalId,
      kind: r.kind,
      surface: "web",
      updatedAt: now,
      set: { ...r.values },
    });
  }
  return out;
}
