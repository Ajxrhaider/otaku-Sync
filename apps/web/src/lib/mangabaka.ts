// apps/web/src/lib/mangabaka.ts
//
// MangaBaka OAuth helpers — a confidential Web client (client_id +
// client_secret) with mandatory PKCE S256, per the official guide and
// the OIDC discovery document:
//   • Consent page  → https://mangabaka.org/auth/oauth2/authorize (browser)
//   • Token endpoint→ https://mangabaka.org/auth/oauth2/token      (server)
//   • Userinfo      → https://mangabaka.org/auth/oauth2/userinfo   (server)
//   • API           → https://api.mangabaka.org                    (server)
//
// Registration: https://mangabaka.org/my/apps/new → Type **Web**
// (keeps a secret), redirect URL byte-exact (MANGABAKA_REDIRECT_URI).
// The secret is shown only once.
//
// MangaBaka-specific rules that are NOT negotiable (official guide):
//   • `openid` is REQUIRED — the API validates access tokens through
//     the userinfo endpoint; tokens without it are rejected 401.
//   • Only S256 is supported as the PKCE challenge method.
//   • `offline_access` is required for a refresh_token to be issued.
//   • Refresh ROTATES: each refresh returns a new refresh token and
//     retires the old one. Sending a retired token again REVOKES every
//     token the app holds for that user — lib/mangabaka-refresh.ts
//     therefore never retries a failed refresh with the same token and
//     persists the new pair conditionally (see the race notes there).
//   • Access tokens live 7 days (expires_in 604800).
import { APP_VERSION } from "@/lib/version";

/** Browser-facing consent page. */
export const MANGABAKA_AUTHORIZE_URL =
  "https://mangabaka.org/auth/oauth2/authorize";
/** Server-to-server token endpoint (code exchange + refresh). */
export const MANGABAKA_TOKEN_URL = "https://mangabaka.org/auth/oauth2/token";
/** Revoke endpoint (used when a user disconnects the app). */
export const MANGABAKA_REVOKE_URL = "https://mangabaka.org/auth/oauth2/revoke";
/** OIDC userinfo — the API's token validity check + identity source. */
export const MANGABAKA_USERINFO_URL =
  "https://mangabaka.org/auth/oauth2/userinfo";
/** API base (library, profile, ...). */
export const MANGABAKA_API_BASE = "https://api.mangabaka.org";
/**
 * Scopes, in the guide's own words: "ask for the fewest scopes you
 * need". openid = mandatory identity; profile = display name;
 * library.read = the dashboard/sync reads (asking now avoids a
 * re-consent when sync push lands); offline_access = refresh token.
 * library.write is deliberately NOT requested until sync push ships.
 */
export const MANGABAKA_SCOPE = "openid profile library.read offline_access";

/**
 * Identify the app on every request (MangaBaka's API etiquette asks
 * clients to name themselves in the User-Agent).
 */
export const MANGABAKA_USER_AGENT = `otaku-sync/1.0 (+https://github.com/Ajxrhaider/otaku-sync)`;

/**
 * The three server-side settings the flow needs. Returns null when any
 * one is missing — callers render "not configured" instead of sending
 * users to a consent page that can never bounce back.
 */
export function mangabakaConfig(): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} | null {
  const clientId = process.env.MANGABAKA_CLIENT_ID?.trim();
  const clientSecret = process.env.MANGABAKA_CLIENT_SECRET?.trim();
  const redirectUri = process.env.MANGABAKA_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  return { clientId, clientSecret, redirectUri };
}

/** Standard headers for a MangaBaka call. */
export function mangabakaHeaders(accessToken?: string): HeadersInit {
  const headers: Record<string, string> = {
    "User-Agent": MANGABAKA_USER_AGENT,
    Accept: "application/json",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

/** Token response shape of POST /auth/oauth2/token (per the guide). */
export interface MangabakaTokens {
  access_token: string;
  token_type: string;
  /** 604800 (7 days). */
  expires_in?: number;
  /** Absolute expiry (epoch seconds) — the guide publishes it. */
  expires_at?: number;
  /** Only when `offline_access` was requested (it is). */
  refresh_token?: string;
  scope?: string;
}

/**
 * Exchange an authorization code (+ PKCE verifier) for tokens.
 * Confidential-client auth: client_secret in the body alongside the
 * code_verifier proving the exchange matches the S256 challenge.
 * The provider's error payload stays server-side (error rule).
 */
export async function exchangeMangabakaCode(
  code: string,
  codeVerifier: string,
): Promise<MangabakaTokens> {
  const config = mangabakaConfig();
  if (!config) throw new Error("MangaBaka is not configured");

  const response = await fetch(MANGABAKA_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": MANGABAKA_USER_AGENT,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: config.clientId,
      client_secret: config.clientSecret,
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
      "[mangabaka] token exchange failed:",
      response.status,
      payload,
    );
    throw new Error(`MangaBaka token exchange failed (${response.status})`);
  }

  return (await response.json()) as MangabakaTokens;
}

/**
 * Rotate a refresh token for a fresh pair. Access tokens last 7 days,
 * so this is the routine path — see lib/mangabaka-refresh.ts for the
 * rotation-race rules (retired-token reuse revokes everything).
 */
export async function refreshMangabakaToken(
  refreshToken: string,
): Promise<MangabakaTokens> {
  const config = mangabakaConfig();
  if (!config) throw new Error("MangaBaka is not configured");

  const response = await fetch(MANGABAKA_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": MANGABAKA_USER_AGENT,
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const payload = await response.text();
    console.error(
      "[mangabaka] token refresh failed:",
      response.status,
      payload,
    );
    throw new Error(`MangaBaka token refresh failed (${response.status})`);
  }

  return (await response.json()) as MangabakaTokens;
}

/** Resolved MangaBaka identity (OIDC userinfo — requires `openid`). */
export interface MangabakaIdentity {
  /** Stable OIDC `sub` claim. */
  id: string;
  /** Display name (`name` claim; MangaBaka exposes no email here). */
  name: string;
}

/**
 * GET userinfo — the authenticated user's identity. This is also the
 * endpoint MangaBaka uses to validate access tokens (a token without
 * `openid` fails here with 401), which makes it the perfect
 * Test-connection probe.
 */
export async function fetchMangabakaSelf(
  accessToken: string,
): Promise<MangabakaIdentity> {
  const response = await fetch(MANGABAKA_USERINFO_URL, {
    method: "GET",
    headers: mangabakaHeaders(accessToken),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    console.error("[mangabaka] userinfo lookup failed:", response.status);
    throw new Error(`MangaBaka profile lookup failed (${response.status})`);
  }

  const data = (await response.json()) as {
    sub?: string;
    name?: string;
  };

  if (!data.sub) {
    throw new Error("MangaBaka user id missing from userinfo response");
  }

  return { id: data.sub, name: data.name || "Unknown User" };
}

/**
 * Expiry Date for the stored credential. The guide publishes BOTH
 * expires_at (epoch seconds) and expires_in — prefer the absolute one,
 * fall back to the relative.
 */
export function mangabakaExpiryDate(tokens: MangabakaTokens): Date | null {
  if (tokens.expires_at && Number.isFinite(tokens.expires_at)) {
    return new Date(tokens.expires_at * 1000);
  }
  if (tokens.expires_in && Number.isFinite(tokens.expires_in)) {
    return new Date(Date.now() + tokens.expires_in * 1000);
  }
  return null;
}

/** Re-export for callers that only need the app version constant. */
export const MANGABAKA_APP_VERSION = APP_VERSION;
