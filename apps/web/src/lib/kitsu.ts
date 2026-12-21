// apps/web/src/lib/kitsu.ts
//
// Kitsu integration helpers — the ONE place that knows Kitsu's API shape.
//
// Why this flow looks different from AniList/MAL: Kitsu has NO browser
// authorization flow. Its own API docs list Authorization Code as "not yet
// implemented", and the maintained Go client states it flatly — "Kitsu only
// has the password grant (and refreshing), no browser authorization"
// (github.com/luevano/libmangal, v0.32.1, Oct 2026). So instead of
// redirect → consent → callback, the connect route accepts the user's Kitsu
// email/username + password ONCE, exchanges it here for tokens, and the
// password is discarded immediately — only tokens are ever stored
// (tracker_credentials via lib/trackers.ts, same row shape as OAuth flows).
//
// Host + User-Agent (verified against the live service 2026-09-17,
// EverythingBox#412):
//   • kitsu.io and kitsu.app both serve /api/edge (neither redirects).
//   • kitsu.io's token endpoint answers clean JSON OAuth errors for ANY
//     User-Agent; kitsu.app's sits behind a Cloudflare challenge for
//     browser/curl UAs (403 Cf-Mitigated) → we default to kitsu.io and
//     always send an explicit non-browser User-Agent.
//   • client_id/client_secret are OPTIONAL — application registration is
//     "not yet implemented" and the docs publish a working sample pair.
//     We send the pair only when BOTH KITSU_CLIENT_ID and
//     KITSU_CLIENT_SECRET are set in env (self-hosters who somehow have
//     their own app registration can use it; everyone else needs nothing).

/** OAuth token endpoint (password + refresh grants only). */
export const KITSU_TOKEN_URL = "https://kitsu.io/api/oauth/token";
/** JSON:API base — current-user lookup, library reads/writes. */
export const KITSU_API_BASE = "https://kitsu.io/api/edge";
/**
 * Explicit non-browser User-Agent. kitsu.io answers JSON for any UA, but
 * sending a stable app UA (a) documents the traffic and (b) keeps us off
 * Cloudflare's browser/curl challenge list if the service moves behind it.
 */
const KITSU_UA = "otaku-sync/1.0 (+https://github.com/Ajxrhaider/otaku-sync)";

/** Tokens returned by the password grant (shape from Kitsu's docs). */
export interface KitsuTokens {
  accessToken: string;
  /** Kitsu issues a refresh token alongside the 30-day access token. */
  refreshToken: string | null;
  /** Seconds until the access token expires (2591963 ≈ 30 days default). */
  expiresInSeconds: number | null;
}

/** The stable Kitsu identity we link a local account to. */
export interface KitsuIdentity {
  /** JSON:API resource id (string) — the providerAccountId. */
  id: string;
  /** Display name (attributes.name), falling back to the slug. */
  name: string;
}

/** Optional self-hosted app registration — null unless BOTH keys are set. */
function optionalClient(): { id: string; secret: string } | null {
  const id = process.env.KITSU_CLIENT_ID?.trim();
  const secret = process.env.KITSU_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
}

/**
 * Exchange Kitsu credentials for tokens (the password grant).
 *
 * The password exists ONLY in this function's request body — it is never
 * logged, never stored, and never returned. Provider error payloads stay
 * server-side; callers surface a generic failure.
 */
export async function exchangeKitsuPassword(
  username: string,
  password: string,
): Promise<KitsuTokens> {
  const body = new URLSearchParams({
    grant_type: "password",
    // Kitsu accepts email OR slug (docs: "<email|slug>").
    username,
    password,
  });
  const client = optionalClient();
  if (client) {
    body.set("client_id", client.id);
    body.set("client_secret", client.secret);
  }

  const res = await fetch(KITSU_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      "User-Agent": KITSU_UA,
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    // Provider says WHY server-side (invalid_grant = wrong email/password);
    // the client only ever sees the route's generic redirect.
    const payload = await res.text().catch(() => "");
    console.error("[kitsu] password grant failed:", res.status, payload);
    throw new Error(`kitsu token exchange failed (${res.status})`);
  }

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) {
    throw new Error("kitsu token exchange returned no access_token");
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresInSeconds:
      typeof data.expires_in === "number" ? data.expires_in : null,
  };
}

/**
 * Resolve the authenticated Kitsu user (JSON:API `filter[self]=true`).
 * Returns id + display name — everything the local account link needs.
 */
export async function fetchKitsuSelf(
  accessToken: string,
): Promise<KitsuIdentity> {
  const res = await fetch(`${KITSU_API_BASE}/users?filter[self]=true`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/vnd.api+json",
      "User-Agent": KITSU_UA,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error("[kitsu] self lookup failed:", res.status);
    throw new Error(`kitsu self lookup failed (${res.status})`);
  }
  const payload = (await res.json()) as {
    data?: Array<{
      id?: string;
      attributes?: { name?: string; slug?: string };
    }>;
  };
  const self = payload.data?.[0];
  if (!self?.id) {
    throw new Error("kitsu self lookup returned no user");
  }
  return {
    id: String(self.id),
    name: self.attributes?.name || self.attributes?.slug || "Kitsu user",
  };
}

/**
 * Exchange a refresh token for a fresh access token (same endpoint, the
 * refresh grant). Wired for the token-refresh path; returns null when the
 * refresh fails so callers can treat it as "reconnect required".
 */
export async function refreshKitsuToken(
  refreshToken: string,
): Promise<KitsuTokens | null> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  const client = optionalClient();
  if (client) {
    body.set("client_id", client.id);
    body.set("client_secret", client.secret);
  }
  try {
    const res = await fetch(KITSU_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": KITSU_UA,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) return null;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      expiresInSeconds:
        typeof data.expires_in === "number" ? data.expires_in : null,
    };
  } catch {
    return null;
  }
}

/** Absolute expiry Date for the credential row, or null when unknown. */
export function kitsuExpiryDate(tokens: KitsuTokens): Date | null {
  return tokens.expiresInSeconds !== null
    ? new Date(Date.now() + tokens.expiresInSeconds * 1000)
    : null;
}
