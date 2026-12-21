// apps/web/src/lib/shikimori.ts
//
// Shikimori OAuth helpers — a confidential client (client_id +
// client_secret) with PKCE S256 on top, against the canonical host
// shikimori.io. Both shikimori.io and shikimori.one serve the same
// official guide, and every endpoint URL in it uses shikimori.io:
//   • Consent page  → https://shikimori.io/oauth/authorize (browser)
//   • Token endpoint→ https://shikimori.io/oauth/token     (server)
//   • API           → https://shikimori.io/api             (server)
//
// Registration: https://shikimori.io/oauth/applications → get
// client_id + client_secret, register the redirect URI byte-exact
// (SHIKIMORI_REDIRECT_URI).
//
// Two Shikimori-specific rules that are NOT negotiable:
//   • EVERY request carries a User-Agent (here: "otaku-sync/1.0").
//     Shikimori bans IPs that send default/library UAs — the official
//     omniauth strategy warns about this explicitly.
//   • Access tokens live ~1 day (expires_in 86400) with a refresh
//     token; lib/shikimori-refresh.ts rotates them (a confidential
//     client that gets no answer may retry the same refresh within
//     30s and receive the same pair back).
//
// Scope: `user_rates` is the library read/write permission — the one
// sync actually needs (whoami works with any valid token; rates do
// not). Omitting scope yields a token without it, silently.
import { APP_VERSION } from "@/lib/version";

/** Browser-facing consent page (shikimori.io — canonical host). */
export const SHIKIMORI_AUTHORIZE_URL = "https://shikimori.io/oauth/authorize";
/** Server-to-server token endpoint. */
export const SHIKIMORI_TOKEN_URL = "https://shikimori.io/oauth/token";
/** API base (whoami, rates, ...). */
export const SHIKIMORI_API_BASE = "https://shikimori.io/api";
/** Library read/write scope sync needs. */
export const SHIKIMORI_SCOPE = "user_rates";

/**
 * User-Agent sent on EVERY Shikimori request. Shikimori bans IPs that
 * omit it or send default client UAs — never strip this header.
 * ("otaku-sync/1.0" mirrors the app name/ver convention in their docs.)
 */
export const SHIKIMORI_USER_AGENT = `otaku-sync/1.0`;

/**
 * The three server-side settings the flow needs. Returns null when any
 * half is missing — callers render "not configured" instead of sending
 * users to a consent page that can never bounce back.
 */
export function shikimoriConfig(): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} | null {
  const clientId = process.env.SHIKIMORI_CLIENT_ID?.trim();
  const clientSecret = process.env.SHIKIMORI_CLIENT_SECRET?.trim();
  const redirectUri = process.env.SHIKIMORI_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  return { clientId, clientSecret, redirectUri };
}

/** Standard headers for a Shikimori call — User-Agent is mandatory. */
export function shikimoriHeaders(accessToken?: string): HeadersInit {
  const headers: Record<string, string> = {
    "User-Agent": SHIKIMORI_USER_AGENT,
    Accept: "application/json",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

/** Token response shape of POST /oauth/token (snake_case, per spec). */
export interface ShikimoriTokens {
  access_token: string;
  token_type: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
}

/**
 * Exchange an authorization code (+ PKCE verifier) for tokens.
 * Confidential-client auth: client_id + client_secret in the body, with
 * the code_verifier proving the exchange matches the S256 challenge.
 * The provider's error payload stays server-side (error rule).
 */
export async function exchangeShikimoriCode(
  code: string,
  codeVerifier: string,
): Promise<ShikimoriTokens> {
  const config = shikimoriConfig();
  if (!config) throw new Error("Shikimori is not configured");

  const response = await fetch(SHIKIMORI_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": SHIKIMORI_USER_AGENT,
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
      "[shikimori] token exchange failed:",
      response.status,
      payload,
    );
    throw new Error(`Shikimori token exchange failed (${response.status})`);
  }

  return (await response.json()) as ShikimoriTokens;
}

/**
 * Rotate a refresh token for a fresh pair. Access tokens last ~1 day,
 * so this is the routine path — see lib/shikimori-refresh.ts.
 */
export async function refreshShikimoriToken(
  refreshToken: string,
): Promise<ShikimoriTokens> {
  const config = shikimoriConfig();
  if (!config) throw new Error("Shikimori is not configured");

  const response = await fetch(SHIKIMORI_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": SHIKIMORI_USER_AGENT,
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
      "[shikimori] token refresh failed:",
      response.status,
      payload,
    );
    throw new Error(`Shikimori token refresh failed (${response.status})`);
  }

  return (await response.json()) as ShikimoriTokens;
}

/** Resolved Shikimori identity for the connected account. */
export interface ShikimoriIdentity {
  /** Stable user id (numeric, as a string). */
  id: string;
  /** Display nickname (Shikimori exposes no email). */
  name: string;
}

/**
 * GET /api/users/whoami — the authenticated user's profile.
 * Requires the mandatory User-Agent + Bearer token.
 */
export async function fetchShikimoriSelf(
  accessToken: string,
): Promise<ShikimoriIdentity> {
  const response = await fetch(`${SHIKIMORI_API_BASE}/users/whoami`, {
    method: "GET",
    headers: shikimoriHeaders(accessToken),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    console.error("[shikimori] whoami lookup failed:", response.status);
    throw new Error(`Shikimori profile lookup failed (${response.status})`);
  }

  const data = (await response.json()) as {
    id?: number;
    nickname?: string;
  };

  if (data.id == null) {
    throw new Error("Shikimori user id missing from whoami response");
  }

  return { id: String(data.id), name: data.nickname || "Unknown User" };
}

/** Expiry Date for the stored credential, or null when not provided. */
export function shikimoriExpiryDate(tokens: ShikimoriTokens): Date | null {
  if (!tokens.expires_in || !Number.isFinite(tokens.expires_in)) return null;
  return new Date(Date.now() + tokens.expires_in * 1000);
}

/** Re-export for callers that only need the app version constant. */
export const SHIKIMORI_APP_VERSION = APP_VERSION;
