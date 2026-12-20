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
export function enqueue(
  userId: string,
  mutation: ProgressMutation,
): boolean {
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
