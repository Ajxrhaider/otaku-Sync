// apps/web/src/auth.ts
//
// NextAuth (Auth.js v5) wiring: Google OAuth + Postgres adapter.
//
// Session contract: EVERY consumer (dashboard, /settings, all /api routes)
// reads `session.user.id` as the stable primary key for tracker credentials
// and sync history. This callback guarantees it is populated for both
// session strategies:
//   - database (our default, adapter present): `user` is the adapter row
//   - jwt (fallback if the adapter/DB is unavailable): `token.sub` is the
//     provider subject
// A session that reaches a page WITHOUT an id must never trigger a
// redirect cycle — pages render an inline "sign out" card instead
// (see app/page.tsx + app/dashboard/page.tsx redirect rules).
//
// Sign-in entry points (this file only wires Google — the OTHER methods
// are hand-rolled OAuth bridges that reuse the tracker connect flows):
//   - Google      → NextAuth provider (keys: AUTH_GOOGLE_ID/SECRET)
//   - AniList     → GET /api/connect/anilist  (works signed-out too)
//   - MyAnimeList → GET /api/connect/myanimelist (works signed-out too)
// The connect callbacks branch on session presence: signed in = link a
// tracker, signed out = create/link the local user and start a session
// (see lib/oauth-signin.ts).
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import PostgresAdapter from "@auth/pg-adapter";
import { Pool } from "@neondatabase/serverless";
import { getGoogleCredentials } from "@/lib/google-keys";

// One pool per server instance (Vercel serverless: one per warm lambda).
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Shared adapter instance: NextAuth uses it for Google sign-in, and the
// AniList/MAL sign-in bridges reuse it to provision users + sessions
// (lib/oauth-signin.ts). One instance = one connection strategy.
export const adapter = PostgresAdapter(
  pool as unknown as Parameters<typeof PostgresAdapter>[0],
);

// Resolve the session signing secret. Use `||` (NOT `??`) for the dev
// fallback: a `.env.local` copied from .env.example often contains
// `AUTH_SECRET=` — an EMPTY STRING, which `??` treats as "set", passes
// `secret: ""` to Auth.js, and triggers MissingSecret at assertConfig in
// dev. Truthiness makes empty/whitespace fall through to the fallback.
// Production keeps the strict path: no secret → Auth.js fails loudly
// instead of signing sessions with a publicly-known key (preflight also
// blocks the deploy).
const resolvedSecret =
  process.env.AUTH_SECRET?.trim() ||
  (process.env.NODE_ENV === "production"
    ? undefined
    : "otaku-sync-local-dev-only-secret");

// ── Terminal output for auth failures ─────────────────────────────────
// Auth.js's default logger dumps a full node_modules stack for BOTH the
// root failure (AdapterError) and the wrapper every page replays when a
// stale session cookie is present (SessionTokenError) — ~100 lines of
// internal frames per page load with the actual database error (e.g.
// `relation "users" does not exist`) buried in the cause chain. This
// logger keeps one compact line per event, surfaces the ROOT cause
// message, and prints ONE actionable hint per process via the live
// auth-tables probe (same check as /status, /api/health, /auth/error).
// Never prints env values, URLs, or stack traces for these two codes.
let authHintPrinted = false;

/**
 * Deepest non-docs-link message in an error's cause chain.
 *
 * Three shapes appear in practice and all must be walked:
 *   1. AuthError subclasses — message is a docs link, keep digging;
 *   2. Auth.js cause wrappers — `{ err: Error, ...meta }` (the default
 *      logger's `[auth][cause]` branch);
 *   3. plain objects with `.message` — @neondatabase/serverless rejects
 *      with an object ("Received network error or non-101 status code"),
 *      NOT an Error instance, so an `instanceof Error`-only walk silently
 *      loses the only human-readable line the failure has.
 */
function rootCauseMessage(err: unknown): string | undefined {
  let cur: unknown = err;
  let deepest: string | undefined;
  for (let i = 0; i < 6; i++) {
    if (cur instanceof Error) {
      const msg = cur.message.trim();
      if (msg && !msg.startsWith("Read more at https://errors.authjs.dev")) {
        deepest = msg;
      }
      cur = cur.cause;
      continue;
    }
    if (cur && typeof cur === "object") {
      const o = cur as { err?: unknown; message?: unknown; msg?: unknown };
      if (o.err !== undefined) {
        cur = o.err; // Auth.js { err, ...meta } wrapper — keep walking.
        continue;
      }
      const m =
        typeof o.message === "string"
          ? o.message
          : typeof o.msg === "string"
            ? o.msg
            : "";
      if (m.trim()) deepest = m.trim();
    }
    break;
  }
  return deepest;
}

/** One-shot, probe-backed hint so the terminal says the fix out loud. */
function printAuthHint(): void {
  if (authHintPrinted) return;
  authHintPrinted = true;
  // Dynamic import: only the failure path pays for the probe module.
  void import("@/lib/auth-tables")
    .then(({ checkAuthTables, databaseTarget }) =>
      checkAuthTables().then((s) => ({ s, target: databaseTarget() })),
    )
    .then(({ s, target }) => {
      const targetPart = target ? ` [target: ${target}]` : "";
      if (s.unreachable) {
        const dnsHint =
          s.reason && /EAI_AGAIN|ENOTFOUND|getaddrinfo/.test(s.reason)
            ? " — DNS could not resolve the host (resolver problem: restart the router or set DNS to 1.1.1.1 / 8.8.8.8), not a password issue"
            : "";
        console.error(
          `[auth][hint] database unreachable${s.reason ? ` (${s.reason})` : ""}${targetPart} — check DATABASE_URL in apps/web/.env.local (host reachable? password? sslmode)${dnsHint}`,
        );
      } else if (!s.ok) {
        console.error(
          `[auth][hint] auth tables missing (${s.missing.join(", ")}) — run: pnpm db:push  (then restart dev)`,
        );
      } else {
        console.error(
          "[auth][hint] auth tables are present — run: pnpm preflight for the next likely cause",
        );
      }
    })
    .catch(() => {
      console.error("[auth][hint] table probe failed — run: pnpm preflight");
    });
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: resolvedSecret,
  // Compact, actionable terminal output (helpers above): one line per
  // event, root cause instead of a node_modules stack, one probe-backed
  // hint per process for the AdapterError / SessionTokenError class of
  // failure. Only `error` is overridden — warn/debug keep the Auth.js
  // defaults (debug is auto-disabled unless config.debug is set).
  logger: {
    error(err) {
      // AuthError carries its display name in `.type` (e.g. the
      // SessionTokenError wrapper); plain Errors report `.name`.
      const tagged = err as { type?: unknown };
      const name =
        typeof tagged.type === "string" && tagged.type ? tagged.type : err.name;
      const cause = rootCauseMessage(err);
      const own =
        err.message &&
        !err.message.startsWith("Read more at https://errors.authjs.dev")
          ? `: ${err.message}`
          : "";
      console.error(`[auth][error] ${name}${own}`);
      if (cause) console.error(`[auth][cause] ${cause}`);
      if (name === "AdapterError" || name === "SessionTokenError") {
        printAuthHint();
      } else if (err.stack) {
        // Other errors keep the stack — they are rare and genuinely novel.
        console.error(err.stack);
      }
    },
  },
  // @auth/pg-adapter is typed against `pg`'s Pool. The Neon serverless Pool
  // exposes the same connect()/query() interface at runtime, so the types are
  // bridged with a cast instead of pulling the `pg` types into this app.
  adapter,
  // Self-hosted behind a reverse proxy (cPanel Passenger → Apache →
  // Cloudflare): Auth.js v5 rejects forwarded hosts unless it is told
  // to trust them (UntrustedHost → sign-in dies at the callback in
  // production). The proxy chain always sets X-Forwarded-*; the test
  // and production origins are same-site HTTPS behind Cloudflare, so
  // trusting the forwarded host is the correct posture here.
  trustHost: true,
  // Register the Google provider ONLY when BOTH credential halves exist
  // (lib/google-keys.ts — AUTH_GOOGLE_* preferred, GOOGLE_* aliases
  // accepted): an unconfigured provider makes Auth.js throw on
  // /api/auth/signin/google (HTTP 500 in the logs), and a half-configured
  // one (ID without secret) failed the same way at the callback. The
  // landing page hides the button to match, and the Setup status
  // checklist points at the "Get your API keys" guide.
  providers: (() => {
    const google = getGoogleCredentials();
    return google ? [Google(google)] : [];
  })(),
  // Route every Auth.js failure through OUR page instead of the built-in
  // bare "Server error — check the server logs" screen: app/auth/error
  // maps the code to a cause and runs the live auth-tables probe, so the
  // `pnpm db:push` case (relation "users" does not exist) diagnoses
  // itself without anyone reading terminal logs.
  pages: {
    error: "/auth/error",
  },
  callbacks: {
    async session({ session, user, token }) {
      // Database strategy passes the adapter row; JWT strategy passes the
      // signed token (subject in `sub`). Prefer the adapter id, fall back
      // to the token subject — never leave `id` undefined when either is
      // available (that state previously caused a / ⇄ /dashboard
      // redirect loop in production).
      const id =
        (user && typeof user.id === "string" ? user.id : undefined) ??
        (typeof token?.sub === "string" ? token.sub : undefined);

      if (session.user && id) {
        session.user.id = id;
      }
      return session;
    },
  },
});
