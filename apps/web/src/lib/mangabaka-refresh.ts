// apps/web/src/lib/mangabaka-refresh.ts
//
// Read-through accessor for a user's MangaBaka OAuth token — the
// mirror of lib/mal-refresh.ts / lib/simkl-refresh.ts /
// lib/shikimori-refresh.ts, PLUS the extra rigor MangaBaka's rotation
// rules demand (official guide):
//
//   • Each refresh returns a NEW refresh token and retires the old
//     one. Sending a retired refresh token again REVOKES every token
//     this app holds for that user — they must sign in again.
//   • There is NO grace window: of two concurrent refreshes with the
//     same token, one gets 400 invalid_grant.
//
// So this module:
//   1. NEVER retries a failed refresh with the same token (that is
//      the revoke trigger).
//   2. Persists the rotated pair with a CONDITIONAL update — only if
//      the stored refresh_token is still the one we used. If another
//      worker rotated first, our write is a no-op instead of clobbering
//      the newer pair with an older one.
//   3. On refresh failure, re-reads the credential: if the token
//      changed underneath us (the concurrent worker won), the fresh
//      access token is already valid — return it rather than failing.
//      Only when the token is unchanged does the failure mean
//      "re-connect required" (null).
//
// Access tokens last 7 days, so rotation is weekly, not daily — the
// 5-minute expiry buffer keeps the common path a plain read.
import { prisma } from "@otaku-sync/db";
import { refreshMangabakaToken, mangabakaExpiryDate } from "@/lib/mangabaka";

const PLATFORM = "mangabaka";

export async function getValidMangabakaToken(
  userId: string,
): Promise<string | null> {
  const credential = await prisma.trackerCredential.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: PLATFORM,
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
    `[Sync Engine] MangaBaka token expired for user ${userId}. Rotating...`,
  );

  const usedRefresh = credential.refresh_token;
  if (!usedRefresh) {
    // Access expired with nothing to rotate — reconnect required.
    return null;
  }

  let data;
  try {
    data = await refreshMangabakaToken(usedRefresh);
  } catch (error) {
    // NEVER resend usedRefresh here (revoke trigger). Re-read once:
    // a concurrent worker may have rotated successfully already.
    const current = await prisma.trackerCredential.findUnique({
      where: {
        userId_platform: { userId, platform: PLATFORM },
      },
    });
    if (
      current &&
      current.refresh_token &&
      current.refresh_token !== usedRefresh
    ) {
      // Someone else persisted a fresh pair — its access token is live.
      return current.access_token;
    }
    // Unchanged: the refresh token is genuinely gone (revoked/invalid)
    // or the network failed — surface "re-connect required".
    console.error(
      `[Sync Engine Fail] MangaBaka token rotation collapsed:`,
      error,
    );
    return null;
  }

  const expiresAt = mangabakaExpiryDate(data);

  // Conditional write: only if nobody rotated since we read.
  const updated = await prisma.trackerCredential.updateMany({
    where: {
      userId,
      platform: PLATFORM,
      refresh_token: usedRefresh,
    },
    data: {
      access_token: data.access_token,
      ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
      ...(expiresAt ? { expires_at: expiresAt } : {}),
    },
  });

  if (updated.count === 0) {
    // Lost the race: another worker already stored a newer pair.
    // Re-read and serve whatever access token is current.
    const current = await prisma.trackerCredential.findUnique({
      where: {
        userId_platform: { userId, platform: PLATFORM },
      },
    });
    if (current) return current.access_token;
  }

  return data.access_token;
}
