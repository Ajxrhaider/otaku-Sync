// apps/web/src/lib/oauth-signin.ts
//
// Hand-rolled "sign in with AniList / MyAnimeList" support.
//
// Why this exists: the app's ONLY NextAuth provider is Google. Deployments
// without Google keys (the default for this project — AniList/MAL keys are
// far easier to get) had NO way to sign in at all: the landing button was
// disabled and every protected page bounced. AniList and MAL already speak
// OAuth 2.0 for the tracker-connect flow, so the same flows double as
// sign-in when the browser arrives WITHOUT a session:
//
//   signed out → /api/connect/<tracker> → provider consent → callback
//                sees no session → provisionAndSignIn() below
//   signed in  → same flow → callback sees a session → link credential
//
// Session creation is done directly against the Auth.js database adapter
// (the same rows NextAuth itself writes): a random 256-bit session token
// in `sessions`, plus the matching httpOnly cookie that `auth()` reads.
// The cookie name mirrors Auth.js's own rule — `__Secure-` prefix only on
// https origins. Adapter methods used here are the standard optional
// interface from @auth/core (all implemented by @auth/pg-adapter):
// getUserByAccount / getUserByEmail / createUser / linkAccount /
// createSession — note the modern interface has NO createAccount; account
// attachment goes through linkAccount.
import { randomBytes, randomUUID } from "crypto";
import type { Adapter, AdapterAccount, AdapterUser } from "next-auth/adapters";
import { adapter } from "@/auth";

// Must match Auth.js's default session lifetime (30 days) so manually
// created sessions expire on the same schedule as Google ones.
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface OAuthSignInInput {
  /** Auth.js provider id — "anilist" or "myanimelist". */
  provider: string;
  /** The provider-side stable account id (AniList Viewer.id / MAL id). */
  providerAccountId: string;
  /** Display name from the provider profile. */
  name?: string | null;
  /**
   * Provider-verified email when the provider returns one (AniList does).
   * Callers pass a synthetic `…@users.otaku-sync.local` address when it
   * does not (MAL); we also fall back to one here so AdapterUser.email
   * (typed non-null) is always satisfied and the unique constraint can
   * never collide with a real mailbox.
   */
  email?: string | null;
  /** OAuth tokens to store on the Account row (future refresh/audit). */
  accessToken?: string;
  refreshToken?: string;
  /** Absolute expiry (epoch seconds) if the provider reported one. */
  expiresAt?: number;
}

/**
 * Find-or-create the local user for a provider account, attach the
 * account row, and mint a database session. Returns the raw session
 * token so the caller can set the cookie on its redirect response.
 *
 * Linking rules:
 *   1. Existing account (provider + providerAccountId) → its user
 *      (the normal returning-user path; no new rows).
 *   2. Else, if the email matches an existing user → link the account to
 *      that user (AniList verified the mailbox; this keeps a Google-
 *      created account and an AniList sign-in on ONE dashboard).
 *   3. Else → create a fresh user, then link the account.
 */
export async function provisionOAuthSession(
  input: OAuthSignInInput,
): Promise<{ sessionToken: string; userId: string }> {
  const a = adapter as Adapter;
  if (!a || typeof a.createUser !== "function" || !a.createSession) {
    // No adapter (misconfigured deployment) — nothing can be provisioned.
    throw new Error("database adapter unavailable");
  }

  // 1) Returning user? (Standard Adapter lookup — implemented by
  //    @auth/pg-adapter as getUserByAccount.)
  let user: AdapterUser | null = a.getUserByAccount
    ? await a.getUserByAccount({
        provider: input.provider,
        providerAccountId: input.providerAccountId,
      })
    : null;

  // 2/3) Link-by-email or create.
  if (!user) {
    const email =
      input.email?.trim() ||
      `${input.provider}-${input.providerAccountId}@users.otaku-sync.local`;

    user =
      (a.getUserByEmail ? await a.getUserByEmail(email) : null) ??
      // id is required by the AdapterUser type; @auth/pg-adapter ignores
      // it (its INSERT omits the column and the DB default fills in), but
      // passing one keeps alternate adapters happy too.
      (await a.createUser({
        id: randomUUID(),
        name: input.name ?? null,
        email,
        emailVerified: null,
      }));

    // Attach the provider identity to the chosen user. linkAccount is the
    // modern Adapter write for this (createAccount no longer exists); the
    // (provider, providerAccountId) pair is unique at the DB level, so a
    // concurrent double-click fails loudly instead of duplicating rows.
    if (!a.linkAccount) {
      throw new Error("database adapter cannot link accounts");
    }
    const account: AdapterAccount = {
      userId: user.id,
      provider: input.provider,
      providerAccountId: input.providerAccountId,
      type: "oauth",
      ...(input.accessToken ? { access_token: input.accessToken } : {}),
      ...(input.refreshToken ? { refresh_token: input.refreshToken } : {}),
      ...(input.expiresAt !== undefined ? { expires_at: input.expiresAt } : {}),
    };
    await a.linkAccount(account);
  }

  // Mint the session exactly the way Auth.js would for database strategy.
  const sessionToken = randomBytes(32).toString("hex");
  await a.createSession({
    sessionToken,
    userId: user.id,
    expires: new Date(Date.now() + SESSION_MAX_AGE_MS),
  });

  return { sessionToken, userId: user.id };
}

/**
 * Cookie name Auth.js uses for the database session token, derived from
 * the request origin: `__Secure-authjs.session-token` on https, plain
 * `authjs.session-token` on http (dev). auth() reads whichever matches
 * the deployment's own rule, so setting the same name here is what makes
 * the hand-minted session visible to every `await auth()` call.
 */
export function sessionCookieName(requestUrl: string): string {
  const isSecure = new URL(requestUrl).protocol === "https:";
  return isSecure ? "__Secure-authjs.session-token" : "authjs.session-token";
}

/** Common cookie options for the session cookie (mirrors Auth.js). */
export function sessionCookieOptions(requestUrl: string) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: new URL(requestUrl).protocol === "https:",
    path: "/",
    maxAge: SESSION_MAX_AGE_MS / 1000,
  };
}
