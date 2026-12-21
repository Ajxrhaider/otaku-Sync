// apps/web/src/lib/sync-history.ts
//
// SyncActivity reads shared by the dashboard server component (initial
// render) and GET /api/sync/history (manual refresh). One query, one shape,
// soft-fails to an empty list when the table/database is unavailable so a
// missing table never breaks the dashboard.
import { prisma } from "@otaku-sync/db";

// Shape of one activity row (mirrors the SyncActivity model, minus relations).
export interface SyncHistoryEntry {
  id: string;
  title: string;
  platform: string;
  action: string;
  fromEpisode: number;
  toEpisode: number;
  createdAt: Date | string;
}

/**
 * The 10 most recent sync activities for a user, newest first.
 * Errors are logged and reported as an empty list (soft-fail contract).
 */
export async function getSyncHistory(
  userId: string,
  take = 10,
): Promise<SyncHistoryEntry[]> {
  try {
    return await prisma.syncActivity.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take,
    });
  } catch (error) {
    // Previously this failure was invisible (empty feed, no logs). Now it is
    // logged here and surfaced by the route as a 500 when hit directly.
    console.error("[sync-history] failed to pull history:", error);
    throw error;
  }
}

/** Soft-fail variant for server components: returns [] instead of throwing. */
export async function getSyncHistorySafe(
  userId: string,
  take = 10,
): Promise<SyncHistoryEntry[]> {
  try {
    return await getSyncHistory(userId, take);
  } catch {
    return [];
  }
}

/**
 * TRUE total of a user's sync activities (the feed itself is capped at
 * `take` rows, so `history.length` under-reports once a user passes 10).
 * Soft-fails to null so the dashboard stat can render "—" instead of a
 * wrong number when the table/database is unavailable.
 */
export async function getSyncActivityCountSafe(
  userId: string,
): Promise<number | null> {
  try {
    return await prisma.syncActivity.count({ where: { userId } });
  } catch {
    return null;
  }
}
