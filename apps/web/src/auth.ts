import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import PostgresAdapter from "@auth/pg-adapter";
import { Pool } from "@neondatabase/serverless";

// In apps/web/src/auth.ts
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const { handlers, auth, signIn, signOut } = NextAuth({
  // @auth/pg-adapter is typed against `pg`'s Pool. The Neon serverless Pool
  // exposes the same connect()/query() interface at runtime, so the types are
  // bridged with a cast instead of pulling the `pg` types into this app.
  adapter: PostgresAdapter(
    pool as unknown as Parameters<typeof PostgresAdapter>[0],
  ),
  providers: [Google],
  callbacks: {
    async session({ session, user }) {
      // Attach the user ID to the session object so we can query trackers later
      if (session?.user) {
        session.user.id = user.id;
      }
      return session;
    },
  },
});
