// apps/web/src/lib/simkl.ts
//
// Simkl OAuth V2 helpers — the AUTH V2 (PKCE + refresh) flow, chosen
// deliberately over V1: Simkl is retiring the /oauth/* V1 endpoints
// around April 2027, and a V1 client_id cannot be upgraded (V2 is a
// separate registration). V2 is standards-compliant OAuth 2.0 with
// mandatory PKCE (S256) — same shape as our MyAnimeList flow.
//
// Two hosts, do not mix them up (the #1 Simkl integration mistake):
//   • Consent page  → https://simkl.com/oauth2/authorize  (browser only)
//   • Token endpoint→ https://api.simkl.com/oauth2/token  (server only)
//
// Registration (free, no approval, up to 3 unverified apps):
//   https://simkl.com/settings/developer/ → "Create new app"
//   Choose client type "Server apps & services" (permanent choice — the
//   server holds the client_secret). The form asks for a redirect URI
//   that must match SIMKL_REDIRECT_URI byte-for-byte.
//
// Every api.simkl.com call carries three identifying query params
// (client_id, app-name, app-version) plus a User-Agent header of the
// form "app-name/version" — requests without them are attributed to the
// anonymous bucket and invisible to the app's Debug analytics.
//
// Tokens (V2): access_token expires in 7 days (604800s); the
// refresh_token lasts 180 days and slides forward on every use. The
// authorization code is single-use and is destroyed even when the
// exchange fails — never retry a code, restart the flow instead.
import { APP_VERSION } from "@/lib/version";

/** Browser-facing consent page (simkl.com — NOT api.simkl.com). */
export const SIMKL_AUTHORIZE_URL = "https://simkl.com/oauth2/authorize";
/** Server-to-server token endpoint (api.simkl.com — NOT simkl.com). */
export const SIMKL_TOKEN_URL = "https://api.simkl.com/oauth2/token";
/** API base for user data (users/settings etc.). */
export const SIMKL_API_BASE = "https://api.simkl.com";

/** app-name query param + User-Agent prefix (docs: "my-app-name/1.0"). */
export const SIMKL_APP_NAME = "otaku-sync";
/** User-Agent sent on every api.simkl.com request: "otaku-sync/1.0". */
export const SIMKL_USER_AGENT = `${SIMKL_APP_NAME}/1.0`;

/**
 * The three server-side settings the flow needs. Returns null when any
 * half is missing — callers render "not configured" instead of sending
 * users to a consent page that can never bounce back.
 */
export function simklConfig(): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} | null {
  const clientId = process.env.SIMKL_CLIENT_ID?.trim();
  const clientSecret = process.env.SIMKL_CLIENT_SECRET?.trim();
  const redirectUri = process.env.SIMKL_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  return { clientId, clientSecret, redirectUri };
}

/**
 * Identifying query params every api.simkl.com request must carry
 * (client_id + app-name + app-version), as a URLSearchParams.
 */
export function simklQuery(): URLSearchParams {
  const query = new URLSearchParams();
  query.set("client_id", process.env.SIMKL_CLIENT_ID?.trim() ?? "");
  query.set("app-name", SIMKL_APP_NAME);
  query.set("app-version", "1.0");
  return query;
}

/** Standard headers for an api.simkl.com call (Bearer when a token exists). */
export function simklHeaders(accessToken?: string): HeadersInit {
  const headers: Record<string, string> = {
    "User-Agent": SIMKL_USER_AGENT,
    Accept: "application/json",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

/** Token response shape of POST /oauth2/token (snake_case, per spec). */
export interface SimklTokens {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

/**
 * Exchange an authorization code (+ PKCE verifier) for tokens.
 * The code is burned by Simkl even on a failed exchange — callers must
 * treat any failure as "restart the flow", never "retry the code".
 * The provider's error payload stays server-side (error rule).
 */
export async function exchangeSimklCode(
  code: string,
  codeVerifier: string,
): Promise<SimklTokens> {
  const config = simklConfig();
  if (!config) throw new Error("Simkl is not configured");

  const response = await fetch(SIMKL_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": SIMKL_USER_AGENT,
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
    console.error("[simkl] token exchange failed:", response.status, payload);
    throw new Error(`Simkl token exchange failed (${response.status})`);
  }

  return (await response.json()) as SimklTokens;
}

/**
 * Rotate a refresh token for a fresh access token (V2 grant). Used by
 * lib/simkl-refresh.ts when the stored 7-day access token expires.
 */
export async function refreshSimklToken(
  refreshToken: string,
): Promise<SimklTokens> {
  const config = simklConfig();
  if (!config) throw new Error("Simkl is not configured");

  const response = await fetch(SIMKL_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": SIMKL_USER_AGENT,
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
    console.error("[simkl] token refresh failed:", response.status, payload);
    throw new Error(`Simkl token refresh failed (${response.status})`);
  }

  return (await response.json()) as SimklTokens;
}

/** Resolved Simkl identity for the connected account. */
export interface SimklIdentity {
  /** Stable account id (Simkl's numeric account.id, as a string). */
  id: string;
  /** Display name (user.name — Simkl exposes no email). */
  name: string;
}

/**
 * GET /users/settings — the authenticated user's profile + account.
 * Requires Bearer token, client_id/app-name/app-version query params,
 * and the User-Agent header (simklHeaders + simklQuery do all three).
 */
export async function fetchSimklSelf(
  accessToken: string,
): Promise<SimklIdentity> {
  const url = new URL(`${SIMKL_API_BASE}/users/settings`);
  url.search = simklQuery().toString();

  const response = await fetch(url, {
    method: "GET",
    headers: simklHeaders(accessToken),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    console.error("[simkl] users/settings lookup failed:", response.status);
    throw new Error(`Simkl profile lookup failed (${response.status})`);
  }

  const data = (await response.json()) as {
    user?: { name?: string };
    account?: { id?: number };
  };

  const id = data.account?.id;
  if (id == null) throw new Error("Simkl account id missing from response");

  return { id: String(id), name: data.user?.name || "Unknown User" };
}

/** Expiry Date for the stored credential, or null when not provided. */
export function simklExpiryDate(tokens: SimklTokens): Date | null {
  if (!tokens.expires_in || !Number.isFinite(tokens.expires_in)) return null;
  return new Date(Date.now() + tokens.expires_in * 1000);
}

/** Re-export for callers that only need the app version constant. */
export const SIMKL_APP_VERSION = APP_VERSION;
