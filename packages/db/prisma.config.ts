import { config as loadEnv } from "dotenv";
import path from "node:path";
import { defineConfig } from "prisma/config";

// Load DATABASE_URL in priority order: the real environment first, then local
// env files. pnpm/turbo run every Prisma command with packages/db as the
// working directory, while Next.js keeps the dev URL in apps/web/.env.local,
// so both locations are checked. dotenv never overwrites variables that are
// already set, and a missing file is not an error.
if (!process.env.DATABASE_URL) {
  loadEnv({ path: path.resolve(__dirname, ".env") });
}
if (!process.env.DATABASE_URL) {
  loadEnv({ path: path.resolve(__dirname, "../../apps/web/.env.local") });
}
if (!process.env.DATABASE_URL) {
  loadEnv({ path: path.resolve(__dirname, "../../apps/web/.env") });
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  // Optional on purpose: `prisma generate`, `validate` and `format` work with
  // no database URL at all. Commands that talk to the database (`db push`,
  // `studio`) require DATABASE_URL and fail with a clear error when it is
  // missing, instead of blocking `generate` during dev/build/CI.
  ...(process.env.DATABASE_URL
    ? { datasource: { url: process.env.DATABASE_URL } }
    : {}),
});
