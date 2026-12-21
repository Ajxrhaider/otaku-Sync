// apps/web/next.config.ts
import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Don't advertise the framework in the X-Powered-By header (minor
  // fingerprinting surface — off by default in production hardening).
  poweredByHeader: false,
  // Explicit Turborepo-aware root: without it Next infers the workspace root
  // from the app directory and can fail to resolve `next/package.json` (seen
  // as "Next.js inferred your workspace root, but it may not be correct").
  // The repo root also lets Turbopack resolve the workspace packages.
  turbopack: {
    root: path.join(import.meta.dirname, "../.."),
  },
  // Workspace packages ship raw TypeScript (their entry points are
  // src/index.ts files with the Prisma-generated client under
  // packages/db/src/generated), so Next must compile them as part of this
  // app instead of treating them as prebuilt node_modules.
  transpilePackages: ["@otaku-sync/db", "@otaku-sync/sync-core"],
  // Keep plain-JavaScript CJS packages out of the server bundle. Next
  // already externalizes `pg` by default; it is listed explicitly so the
  // intent is clear. The Prisma-generated client is intentionally NOT
  // externalized — it lives inside the workspace and must be transpiled.
  serverExternalPackages: ["pg"],
  images: {
    // next/image refuses remote hosts without an allowlist; Google OAuth
    // avatars come from lh3.googleusercontent.com (session.user.image).
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
};

export default nextConfig;
