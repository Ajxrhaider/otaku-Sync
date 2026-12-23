// apps/web/src/lib/mal-refresh.ts
//
// Read-through accessor for a user's MyAnimeList OAuth token: returns the
// stored access_token when still valid (5-minute expiry buffer), and —
// when expired — performs the refresh-token rotation against MAL's token
// endpoint, persists the rotated pair, and returns the new access token.
// Any failure (no credential, rejected refresh, network) yields null so
// callers treat it as "re-connect required" instead of guessing.
//
// Two hardenings over the naive version (both learned the hard way):
//
//   1. SINGLE-FLIGHT per user — MAL rotates refresh tokens (the old one
//      dies the moment a new one is issued). Two concurrent requests that
//      both see "expired" would spend the same refresh token twice; the
//      second gets invalid_grant and the stored pair is bricked. All
//      callers for one user now share one in-flight rotation promise.
//
//   2. FORCE option — MAL can invalidate an access token BEFORE our
//      expiry clock says it should (revocation, password change, clock
//      skew). Callers that just got a 401 pass { force: true } to rotate
//      anyway and retry once instead of failing the whole mutation.
import { prisma } from "@otaku-sync/db";

/** One rotation at a time per user — see header note 1. */
const inFlight = new Map<string, Promise<string | null>>();

/**
 * Pure expiry decision (unit-tested): a missing timestamp counts as
 * already expired so the token gets rotated instead of trusted forever,
 * and the 5-minute buffer absorbs execution delays between check and use.
 */
export function isMalTokenExpired(
  expiresAt: Date | null | undefined,
  now: number = Date.now(),
  bufferMs: number = 5 * 60 * 1000,
): boolean {
  return now + bufferMs >= new Date(expiresAt ?? 0).getTime();
}

export interface MalTokenOptions {
  /** Rotate even if our clock says the token is still valid (post-401 retry). */
  force?: boolean;
}

export async function getValidMalToken(
  userId: string,
  options: MalTokenOptions = {},
): Promise<string | null> {
  const existing = inFlight.get(userId);
  if (existing) {
    // Join the rotation already running for this user — whichever
    // flavor started it, a token rotated milliseconds ago is fresh
    // enough for every caller.
    return existing;
  }

  const promise = readThrough(userId, options).finally(() => {
    if (inFlight.get(userId) === promise) inFlight.delete(userId);
  });
  inFlight.set(userId, promise);
  return promise;
}

async function readThrough(
  userId: string,
  options: MalTokenOptions,
): Promise<string | null> {
  const credential = await prisma.trackerCredential.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: "myanimelist",
      },
    },
  });

  if (!credential) return null;

  // expires_at is nullable in the schema: a missing timestamp is treated
  // as already expired so the token gets rotated instead of trusted
  // forever. { force: true } skips the freshness check entirely.
  const isExpired = isMalTokenExpired(credential.expires_at);
  if (!options.force && !isExpired) {
    return credential.access_token;
  }

  console.log(
    `[Sync Engine] MAL Token ${options.force ? "forced-rotated (post-401)" : "expired"} for user ${userId}. Initiating automatic rotation...`,
  );

  try {
    const response = await fetch("https://myanimelist.net/v1/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: process.env.MAL_CLIENT_ID!,
        client_secret: process.env.MAL_CLIENT_SECRET || "",
        grant_type: "refresh_token",
        refresh_token: credential.refresh_token ?? "",
      }),
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      // invalid_grant = MAL says the STORED refresh token is dead
      // (revoked on MAL's site, password change, or an old double-spend).
      // Single-flight makes that rare, but when it happens only a
      // Disconnect → Connect in Settings can revive the link.
      const body = await response.text().catch(() => "");
      const rejected = body.includes("invalid_grant");
      console.error(
        `[Sync Engine Fail] MAL token rotation rejected (${response.status})${rejected ? " — stored refresh token is dead; reconnect required (Settings → Disconnect → Connect)" : ""}:`,
        body.slice(0, 300),
      );
      return null;
    }

    const data = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) {
      console.error("[Sync Engine Fail] MAL rotation returned no access_token");
      return null;
    }

    const updated = await prisma.trackerCredential.update({
      where: {
        userId_platform: {
          userId,
          platform: "myanimelist",
        },
      },
      data: {
        access_token: data.access_token,
        // Some providers omit refresh_token on rotation — keep the old
        // one rather than NULLing the only credential we may refresh with.
        ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
        expires_at: new Date(Date.now() + (data.expires_in ?? 3600) * 1000),
      },
    });

    return updated.access_token;
  } catch (error) {
    console.error(
      `[Sync Engine Fail] Automatic token rotation collapsed:`,
      error,
    );
    return null;
  }
}
