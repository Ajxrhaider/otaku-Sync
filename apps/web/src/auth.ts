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
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import PostgresAdapter from "@auth/pg-adapter";
import { Pool } from "@neondatabase/serverless";

// One pool per server instance (Vercel serverless: one per warm lambda).
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const { handlers, auth, signIn, signOut } = NextAuth({
  // Session signing secret. Production REQUIRES AUTH_SECRET (preflight
  // blocks a deploy without it); local development falls back to a fixed
  // value so a fresh clone can run before an operator has generated one —
  // the fallback must never be used in production, hence the NODE_ENV
  // guard (there it stays undefined and Auth.js fails loudly instead of
  // silently signing sessions with a publicly-known key).
  secret:
    process.env.AUTH_SECRET ??
    (process.env.NODE_ENV === "production"
      ? undefined
      : "otaku-sync-local-dev-only-secret"),
  // @auth/pg-adapter is typed against `pg`'s Pool. The Neon serverless Pool
  // exposes the same connect()/query() interface at runtime, so the types are
  // bridged with a cast instead of pulling the `pg` types into this app.
  adapter: PostgresAdapter(
    pool as unknown as Parameters<typeof PostgresAdapter>[0],
  ),
  // Register the Google provider ONLY when its keys exist: an unconfigured
  // provider makes Auth.js throw on /api/auth/signin/google (HTTP 500 in
  // the logs). The landing page hides the button to match, and the Setup
  // status checklist points at the "Get your API keys" guide.
  providers: process.env.AUTH_GOOGLE_ID ? [Google] : [],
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
