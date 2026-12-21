// apps/web/src/lib/shikimori-refresh.ts
//
// Read-through accessor for a user's Shikimori OAuth token — the exact
// mirror of lib/mal-refresh.ts / lib/simkl-refresh.ts for Shikimori.
// Returns the stored access_token while still valid (5-minute expiry
// buffer) and, when expired, rotates the refresh token against
// Shikimori's /oauth/token, persists the new pair, and returns the
// fresh access token.
//
// Why this matters MORE here than on any other platform: Shikimori
// access tokens last ~1 DAY (expires_in 86400) — without rotation a
// connected account goes stale overnight. The refresh token moves the
// window forward on every use, so an active deployment never has to
// re-consent. Any failure (no credential, rejected refresh, network)
// yields null so callers treat it as "re-connect required" instead of
// guessing.
import { prisma } from "@otaku-sync/db";
import { refreshShikimoriToken, shikimoriExpiryDate } from "@/lib/shikimori";

export async function getValidShikimoriToken(
  userId: string,
): Promise<string | null> {
  const credential = await prisma.trackerCredential.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: "shikimori",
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
    `[Sync Engine] Shikimori token expired for user ${userId}. Rotating...`,
  );

  try {
    const data = await refreshShikimoriToken(credential.refresh_token ?? "");
    const expiresAt = shikimoriExpiryDate(data);

    const updated = await prisma.trackerCredential.update({
      where: {
        userId_platform: {
          userId,
          platform: "shikimori",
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
    console.error(
      `[Sync Engine Fail] Shikimori token rotation collapsed:`,
      error,
    );
    return null;
  }
}
