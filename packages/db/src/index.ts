// Prisma 7 (`prisma-client` generator): the client is generated as plain
// TypeScript into src/generated/prisma by the `db:generate` turbo task
// (run automatically before dev, build and check-types). Importing from
// `@prisma/client` would hit the legacy `.prisma/client/default` shim and
// throw MODULE_NOT_FOUND, because Prisma 7 no longer generates into
// node_modules implicitly.
import { PrismaClient } from "./generated/prisma/client";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

// Safe fallback for Next.js build evaluation
const rawDatabaseUrl =
  process.env.DATABASE_URL || "postgresql://mock:mock@localhost:5432/mock";

// Bound every connection attempt (seconds). Default node-postgres waits
// on the OS timer, so a DNS outage (getaddrinfo EAI_AGAIN) stacked
// sequential auth/library reads into 25-36 s pages. String-append — a
// URL round-trip would re-encode passwords.
const databaseUrl = (() => {
  if (rawDatabaseUrl.includes("connect_timeout=")) return rawDatabaseUrl;
  return rawDatabaseUrl.includes("?")
    ? `${rawDatabaseUrl}&connect_timeout=3`
    : `${rawDatabaseUrl}?connect_timeout=3`;
})();

// Initialize the Postgres connection pool
const pool = new Pool({ connectionString: databaseUrl });
const adapter = new PrismaPg(pool);

export const prisma = globalForPrisma.prisma || new PrismaClient({ adapter });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

// Re-export the generated client (Prisma namespace, model types, enums) so
// consumers only ever import from `@otaku-sync/db`.
export * from "./generated/prisma/client";
