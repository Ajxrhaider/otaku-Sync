// apps/web/src/lib/animeoshi.ts
//
// AnimeOshi OAuth helpers — a PUBLIC client (client_id, no secret) with
// PKCE S256, reverse-engineered from the reference integration
// (MALSync PR #4224, merged 2026-11-02: src/animeoshi/oauth.ts +
// src/_provider/AnimeOshi/*):
//   • Consent page  → https://www.animeoshi.com/oauth/consent (browser)
//   • Token endpoint→ https://www.animeoshi.com/api/anime/v1/oauth/token
//   • API           → https://www.animeoshi.com/api/anime/v1
//   • Identity      → GET …/external/profile  → { username, avatar }
//
// Registration: AnimeOshi publishes NO self-serve developer portal —
// client_ids are issued by the AnimeOshi team (MALSync's is the
// string "malsync"). Request one with your redirect URL registered
// byte-exact (ANIMEOSHI_REDIRECT_URI); the consent page renders for
// unknown ids but the token endpoint enforces registration.
//
// AnimeOshi-specific rules from the reference implementation:
//   • NO scope parameter — the reference flow sends none; do not invent
//     scopes the provider may reject.
//   • Public client: the token exchange carries client_id + PKCE
//     verifier only — NEVER a client secret (there is none to send).
//   • Access-token lifetime is not documented; MALSync stores the pair
//     and refreshes on 401 instead of on a timer — the refresh module
//     mirrors that (rotate on explicit expiry if published, else on
//     rejection via the test probe).
//   • Refresh ROTATES: both grants answer with a new refresh_token
//     (the reference implementation persists both on every refresh).
import { APP_VERSION } from "@/lib/version";

/** Browser-facing consent page. */
export const ANIMEOSHI_AUTHORIZE_URL =
  "https://www.animeoshi.com/oauth/consent";
/** Server-to-server token endpoint (code exchange + refresh). */
export const ANIMEOSHI_TOKEN_URL =
  "https://www.animeoshi.com/api/anime/v1/oauth/token";
/** API base (profile, watchlist, ratings — sync uses these later). */
export const ANIMEOSHI_API_BASE = "https://www.animeoshi.com/api/anime/v1";

/** Identify the app on API requests (plain, versioned). */
export const ANIMEOSHI_USER_AGENT = `otaku-sync/1.0 (+https://github.com/Ajxrhaider/otaku-sync)`;

/**
 * The two server-side settings the flow needs (public client — no
 * secret exists). Returns null when either is missing — callers render
 * "not configured" instead of sending users to a consent page that can
 * never bounce back.
 */
export function animeoshiConfig(): {
  clientId: string;
  redirectUri: string;
} | null {
  const clientId = process.env.ANIMEOSHI_CLIENT_ID?.trim();
  const redirectUri = process.env.ANIMEOSHI_REDIRECT_URI?.trim();
  if (!clientId || !redirectUri) return null;
  return { clientId, redirectUri };
}

/** Standard headers for an authenticated AnimeOshi API call. */
export function animeoshiHeaders(accessToken?: string): HeadersInit {
  const headers: Record<string, string> = {
    "User-Agent": ANIMEOSHI_USER_AGENT,
    Accept: "application/json",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

/** Token response shape of POST /oauth/token (per the reference). */
export interface AnimeoshiTokens {
  access_token: string;
  token_type?: string;
  /** Present when the provider publishes a lifetime (may be absent). */
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
}

/**
 * Thrown ONLY for 401/403 on an authenticated call — the signal the
 * reference implementation treats as "token rejected, refresh once and
 * retry". Everything else stays a plain Error.
 */
export class AnimeoshiAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnimeoshiAuthError";
  }
}

/**
 * Exchange an authorization code (+ PKCE verifier) for tokens.
 * Public-client auth: client_id + code_verifier prove the exchange —
 * exactly the four fields the reference implementation sends (no
 * secret exists). The provider's error payload stays server-side.
 */
export async function exchangeAnimeoshiCode(
  code: string,
  codeVerifier: string,
): Promise<AnimeoshiTokens> {
  const config = animeoshiConfig();
  if (!config) throw new Error("AnimeOshi is not configured");

  const response = await fetch(ANIMEOSHI_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": ANIMEOSHI_USER_AGENT,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: config.clientId,
      code,
      redirect_uri: config.redirectUri,
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const payload = await response.text();
    // Real cause server-side; the client only ever sees the flash/500.
    console.error(
      "[animeoshi] token exchange failed:",
      response.status,
      payload,
    );
    throw new Error(`AnimeOshi token exchange failed (${response.status})`);
  }

  return (await response.json()) as AnimeoshiTokens;
}

/**
 * Rotate a refresh token for a fresh pair (both come back rotated —
 * the reference persists both). Same four public-client fields as the
 * code exchange, plus the refresh token.
 */
export async function refreshAnimeoshiToken(
  refreshToken: string,
): Promise<AnimeoshiTokens> {
  const config = animeoshiConfig();
  if (!config) throw new Error("AnimeOshi is not configured");

  const response = await fetch(ANIMEOSHI_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": ANIMEOSHI_USER_AGENT,
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: config.clientId,
      refresh_token: refreshToken,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const payload = await response.text();
    console.error(
      "[animeoshi] token refresh failed:",
      response.status,
      payload,
    );
    throw new Error(`AnimeOshi token refresh failed (${response.status})`);
  }

  return (await response.json()) as AnimeoshiTokens;
}

/** Resolved AnimeOshi identity for the connected account. */
export interface AnimeoshiIdentity {
  /**
   * Stable account key: AnimeOshi's profile response exposes
   * `username` (unique, appears in the public profile URL). If the
   * provider ever adds a numeric `id`, prefer it — handled below.
   */
  id: string;
  /** Display username (the reference reads `username` + `avatar`). */
  name: string;
}

/**
 * GET /external/profile — the authenticated user's identity. The
 * reference uses this as its "am I signed in" check, which makes it
 * the natural Test-connection probe. 401/403 raise AnimeoshiAuthError
 * so callers can rotate the refresh token once and retry.
 */
export async function fetchAnimeoshiSelf(
  accessToken: string,
): Promise<AnimeoshiIdentity> {
  const response = await fetch(`${ANIMEOSHI_API_BASE}/external/profile`, {
    method: "GET",
    headers: animeoshiHeaders(accessToken),
    signal: AbortSignal.timeout(10_000),
  });

  if (response.status === 401 || response.status === 403) {
    throw new AnimeoshiAuthError(
      `AnimeOshi rejected the token (${response.status})`,
    );
  }
  if (!response.ok) {
    console.error("[animeoshi] profile lookup failed:", response.status);
    throw new Error(`AnimeOshi profile lookup failed (${response.status})`);
  }

  const data = (await response.json()) as {
    id?: number | string;
    username?: string | null;
    avatar?: string | null;
  };

  if (!data.username) {
    throw new Error("AnimeOshi username missing from profile response");
  }

  return {
    id: data.id != null ? String(data.id) : data.username,
    name: data.username,
  };
}

/**
 * Expiry Date for the stored credential, or null when the provider
 * publishes no lifetime (unknown — see the module header: refresh then
 * happens on 401 via the probe, not on a timer).
 */
export function animeoshiExpiryDate(tokens: AnimeoshiTokens): Date | null {
  if (tokens.expires_in && Number.isFinite(tokens.expires_in)) {
    return new Date(Date.now() + tokens.expires_in * 1000);
  }
  return null;
}

/** Re-export for callers that only need the app version constant. */
export const ANIMEOSHI_APP_VERSION = APP_VERSION;
