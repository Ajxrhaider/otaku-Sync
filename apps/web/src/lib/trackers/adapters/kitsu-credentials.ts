// Shared Kitsu credential access: read-through token with the 5-minute
// expiry buffer and refresh-token rotation. Used by the sync-push adapter
// AND the library importer — one credential path for every reader.
import { prisma } from "@otaku-sync/db";
import {
  KITSU_API_BASE,
  kitsuExpiryDate,
  refreshKitsuToken,
} from "@/lib/kitsu";

export const KITSU_JSONAPI = "application/vnd.api+json";

/** Read-through token accessor (mirror of lib/*-refresh.ts helpers). */
export async function getValidKitsuToken(
  userId: string,
): Promise<string | null> {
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

/** Authenticated Kitsu user id (self lookup). */
export async function kitsuSelfUserId(token: string): Promise<string | null> {
  const res = await fetch(`${KITSU_API_BASE}/users?filter[self]=true`, {
    headers: { Authorization: `Bearer ${token}`, Accept: KITSU_JSONAPI },
  });
  if (!res.ok) return null;
  const rows = ((await res.json()) as { data?: Array<{ id?: string }> }).data;
  return rows?.[0]?.id ?? null;
}
