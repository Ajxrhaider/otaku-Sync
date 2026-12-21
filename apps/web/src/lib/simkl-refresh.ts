// apps/web/src/lib/simkl-refresh.ts
//
// Read-through accessor for a user's Simkl OAuth token — the exact
// mirror of lib/mal-refresh.ts for Simkl AUTH V2. Returns the stored
// access_token while still valid (5-minute expiry buffer) and, when
// expired, rotates the refresh token against Simkl's V2 token endpoint,
// persists the new pair, and returns the fresh access token.
//
// Why rotation matters more here than on MAL: V2 access tokens only
// last 7 days, while refresh tokens last 180 days and slide forward on
// every use — a user in regular use never re-consents, but an app that
// never refreshes does. Any failure (no credential, rejected refresh,
// network) yields null so callers treat it as "re-connect required"
// instead of guessing.
import { prisma } from "@otaku-sync/db";
import { refreshSimklToken, simklExpiryDate } from "@/lib/simkl";

export async function getValidSimklToken(
  userId: string,
): Promise<string | null> {
  const credential = await prisma.trackerCredential.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: "simkl",
      },
    },
  });

  if (!credential) return null;

  // 5-minute buffer for execution delay; a missing expires_at is treated
  // as already expired so the token gets rotated instead of trusted.
  const isExpired =
    new Date(Date.now() + 5 * 60 * 1000) >=
    new Date(credential.expires_at ?? 0);

  if (!isExpired) {
    return credential.access_token;
  }

  console.log(
    `[Sync Engine] Simkl token expired for user ${userId}. Rotating...`,
  );

  try {
    const data = await refreshSimklToken(credential.refresh_token ?? "");
    const expiresAt = simklExpiryDate(data);

    const updated = await prisma.trackerCredential.update({
      where: {
        userId_platform: {
          userId,
          platform: "simkl",
        },
      },
      data: {
        access_token: data.access_token,
        ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
        ...(expiresAt ? { expires_at: expiresAt } : {}),
      },
    });

    return updated.access_token;
  } catch (error) {
    console.error(`[Sync Engine Fail] Simkl token rotation collapsed:`, error);
    return null;
  }
}
