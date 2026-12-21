// apps/web/src/lib/mangaupdates.ts
//
// MangaUpdates integration helpers — the ONE place that knows MU's API
// shape. Like Kitsu, MangaUpdates has NO OAuth client registration and
// NO browser consent flow: the official API (api.mangaupdates.com,
// OpenAPI 1.0.0) authenticates user endpoints with a session JWT that
// `PUT /account/login` mints from a username + password (confirmed by
// the merged Dartotsu integration and Manick's reply on the official
// API forum: "create a session token … returns the JWT … the same one
// that serves as your browser cookie"). So the connect route accepts
// the user's MU credentials ONCE, exchanges them here, and discards
// the password — only the token is stored, exactly like lib/kitsu.ts.
//
// Rules that come from the official Acceptable Use Policy (read live
// from api.mangaupdates.com):
//   • User-Agent MUST name the app + how to reach you
//     (`MyReader/2.1 (+https://example.com/contact)` is their example).
//     Empty/generic/browser-mimicking UAs get the lowest priority and
//     may be blocked → we always send `otaku-sync/1.0 (+repo url)`.
//   • 429 = over the limit (honor Retry-After), 412 = the five-second
//     update throttle (writes only — our read-only probes never see it).
//   • POST /account/logout must NEVER be called: MU has a single shared
//     session, so logging out via the API also kills the user's browser
//     session (and their website logout kills our token — the form copy
//     tells users to reconnect if that happens).
//
// Identity: GET /account/profile → `user_id` (number) + `username`.
// Expiry: MU does not document a token lifetime, so we read the JWT's
// standard `exp` claim when present (null = unknown; the Test
// connection probe is what surfaces a dead session).
export const MANGAUPDATES_API_BASE = "https://api.mangaupdates.com/v1";

/**
 * Required identifying User-Agent (Acceptable Use Policy: name + contact
 * on every request — generic UAs get throttled or blocked).
 */
export const MANGAUPDATES_USER_AGENT =
  "otaku-sync/1.0 (+https://github.com/Ajxrhaider/otaku-sync)";

/** Standard headers for a MangaUpdates call — UA always present. */
export function mangaupdatesHeaders(accessToken?: string): HeadersInit {
  const headers: Record<string, string> = {
    "User-Agent": MANGAUPDATES_USER_AGENT,
    Accept: "application/json",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

/** Login outcome: the session JWT + its expiry when the JWT says so. */
export interface MangaupdatesSession {
  /** The session JWT — this is the ONLY thing we store. */
  token: string;
  /** From the JWT `exp` claim; null when absent/unparseable. */
  expiresAt: Date | null;
}

/** The stable MangaUpdates identity we link a local account to. */
export interface MangaupdatesIdentity {
  /** `user_id` (number) as a string — the providerAccountId. */
  id: string;
  /** Display username (MU exposes no email on profile). */
  name: string;
}

/**
 * Read the standard `exp` claim (seconds since epoch) out of a JWT.
 * Defensive: any malformed segment yields null instead of throwing —
 * an unknown expiry just means the Test probe decides liveness.
 */
export function jwtExpiryDate(token: string): Date | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = Buffer.from(payload, "base64url").toString("utf8");
    const claims = JSON.parse(json) as { exp?: unknown };
    if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) {
      return null;
    }
    return new Date(claims.exp * 1000);
  } catch {
    return null;
  }
}

/**
 * Exchange MU credentials for a session token
 * (`PUT /account/login` → `context.session_token`).
 *
 * The password exists ONLY in this function's request body — it is
 * never logged, never stored, never returned. Provider payloads (the
 * `reason` field on errors) stay server-side; callers surface a
 * generic failure.
 */
export async function loginMangaupdates(
  username: string,
  password: string,
): Promise<MangaupdatesSession> {
  const response = await fetch(`${MANGAUPDATES_API_BASE}/account/login`, {
    method: "PUT",
    headers: {
      ...mangaupdatesHeaders(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    // Real cause server-side only (401 = bad credentials; 429 = throttle).
    const payload = await response.text();
    console.error("[mangaupdates] login failed:", response.status, payload);
    throw new Error(`MangaUpdates login failed (${response.status})`);
  }

  const data = (await response.json()) as {
    context?: { session_token?: unknown };
    reason?: unknown;
  };

  const token = data.context?.session_token;
  if (typeof token !== "string" || !token) {
    console.error(
      "[mangaupdates] login response carried no session token:",
      typeof data.reason === "string" ? data.reason : "missing context",
    );
    throw new Error("MangaUpdates login returned no session token");
  }

  return { token, expiresAt: jwtExpiryDate(token) };
}

/**
 * GET /account/profile — the authenticated member's record
 * (requires the mandatory User-Agent + Bearer session token).
 */
export async function fetchMangaupdatesSelf(
  accessToken: string,
): Promise<MangaupdatesIdentity> {
  const response = await fetch(`${MANGAUPDATES_API_BASE}/account/profile`, {
    method: "GET",
    headers: mangaupdatesHeaders(accessToken),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    console.error("[mangaupdates] profile lookup failed:", response.status);
    throw new Error(`MangaUpdates profile lookup failed (${response.status})`);
  }

  const data = (await response.json()) as {
    user_id?: number;
    username?: string;
  };

  if (data.user_id == null) {
    throw new Error("MangaUpdates user id missing from profile response");
  }

  return {
    id: String(data.user_id),
    name: data.username || "Unknown User",
  };
}
