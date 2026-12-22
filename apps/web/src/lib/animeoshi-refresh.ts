// apps/web/src/lib/animeoshi-refresh.ts
//
// Read-through accessor for a user's AnimeOshi OAuth token — the
// mirror of lib/mal-refresh.ts / lib/simkl-refresh.ts /
// lib/shikimori-refresh.ts / lib/mangabaka-refresh.ts, adapted to the
// one quirk AnimeOshi has (from the MALSync reference integration):
//
//   • Access-token lifetime is NOT published. MALSync stores the pair
//     and refreshes when the API answers 401 — not on a timer. So:
//     - credential WITH expires_at → rotate inside the 5-minute buffer
//       (same as every other platform);
//     - credential WITHOUT expires_at → trust the stored access token
//       and let the caller's 401 trigger rotateAnimeoshiToken() once
//       (the Test probe does exactly that).
//   • Refresh ROTATES (the reference persists both new tokens on every
//     refresh). Persistence here is a conditional update — only if the
//     stored refresh_token is still the one we used — so a concurrent
//     rotation is never clobbered by a stale pair.
//   • A failed refresh means "re-connect required" (null) — the
//     reference clears its stored refresh on failure too.
import { prisma } from "@otaku-sync/db";
import { refreshAnimeoshiToken, animeoshiExpiryDate } from "@/lib/animeoshi";

const PLATFORM = "animeoshi";

export async function getValidAnimeoshiToken(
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

  // Known expiry → rotate inside the 5-minute buffer. Unknown expiry
  // (null) → trust the token; a 401 surfaces through the probe's
  // rotate-once path instead (MALSync semantics).
  if (credential.expires_at) {
    const isExpired =
      new Date(Date.now() + 5 * 60 * 1000) >= new Date(credential.expires_at);
    if (isExpired) {
      console.log(
        `[Sync Engine] AnimeOshi token expired for user ${userId}. Rotating...`,
      );
      return rotateAnimeoshiToken(userId);
    }
  }

  return credential.access_token;
}

/**
 * Force a refresh rotation now (used when a call comes back 401/403,
 * and when a known expiry has passed). Conditional persist + conflict
 * re-read, same discipline as the MangaBaka module. Returns the fresh
 * access token, or null when the refresh token is gone (re-connect).
 */
export async function rotateAnimeoshiToken(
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

  const usedRefresh = credential?.refresh_token;
  if (!credential || !usedRefresh) return null;

  let data;
  try {
    data = await refreshAnimeoshiToken(usedRefresh);
  } catch (error) {
    // Do not resend the same refresh token — re-read once in case a
    // concurrent worker already rotated successfully.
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
      return current.access_token;
    }
    console.error(
      `[Sync Engine Fail] AnimeOshi token rotation collapsed:`,
      error,
    );
    return null;
  }

  const expiresAt = animeoshiExpiryDate(data);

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
    // Lost the race — serve whatever access token is current now.
    const current = await prisma.trackerCredential.findUnique({
      where: {
        userId_platform: { userId, platform: PLATFORM },
      },
    });
    if (current) return current.access_token;
  }

  return data.access_token;
}
