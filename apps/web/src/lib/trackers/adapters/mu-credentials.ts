// Shared MangaUpdates credential access for the sync-push adapter.
// Re-exports the module's API constants + headers so the adapter has one
// import surface, and adds the same read-through token accessor pattern the
// other adapters use (MU has no refresh grant — the session JWT is the
// only stored credential; when it dies the Test probe / connect flow
// re-establishes it).
export {
  MANGAUPDATES_API_BASE,
  MANGAUPDATES_USER_AGENT,
  mangaupdatesHeaders,
} from "@/lib/mangaupdates";
import { getAccessToken } from "@/lib/trackers";

/** Stored MU session JWT for a user (null → re-connect required). */
export async function getAccessTokenForPush(
  userId: string,
): Promise<string | null> {
  return getAccessToken(userId, "mangaupdates");
}
