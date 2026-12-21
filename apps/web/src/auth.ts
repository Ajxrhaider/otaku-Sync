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

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: resolvedSecret,
  // @auth/pg-adapter is typed against `pg`'s Pool. The Neon serverless Pool
  // exposes the same connect()/query() interface at runtime, so the types are
  // bridged with a cast instead of pulling the `pg` types into this app.
  adapter,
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
