// apps/web/next.config.ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @otaku-sync/db ships raw TypeScript (its entry point is src/index.ts and
  // it contains the Prisma-generated client under src/generated), so Next has
  // to compile it as part of this app.
  transpilePackages: ["@otaku-sync/db"],
  // Keep plain-JavaScript CJS packages out of the server bundle. Next already
  // externalizes `pg` by default; it is listed explicitly so the intent is
  // clear. The Prisma-generated client is intentionally NOT externalized —
  // it now lives inside the workspace and must be transpiled, not required
  // from node_modules.
  serverExternalPackages: ["pg"],
};

export default nextConfig;
