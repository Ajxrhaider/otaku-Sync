// apps/web/src/app/api/health/route.ts
//
// Liveness/readiness endpoint (voix-erp-style health contract):
//   200 + { status: "ok" }        → process up AND database reachable
//   200 + { status: "degraded" }  → process up, database unreachable
// Never exposes env values, connection strings, or stack traces — safe to
// probe from uptime monitors and Vercel deployment checks. The `env` block
// carries file labels and key NAMES only (lib/env-scan.ts) so an operator
// can see why providers are off directly from the probe.
import { NextResponse } from "next/server";
import { prisma } from "@otaku-sync/db";
import { APP_VERSION } from "@/lib/version";
import { getGoogleCredentials } from "@/lib/google-keys";
import { getEnvDiagnostics } from "@/lib/env-scan";
import { checkAuthTables } from "@/lib/auth-tables";

export const dynamic = "force-dynamic"; // never cached by the router

// Trimmed boolean — a whitespace-only value must not count as configured
// (a stray space in the env file used to render buttons that 500'd).
const nonEmpty = (key: string) => Boolean(process.env[key]?.trim());

export async function GET(request: Request) {
  const started = process.hrtime.bigint();

  // Correlate with middleware-assigned X-Request-ID when present.
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();

  // Probe the database with a trivial query; failures degrade the report
  // instead of throwing (the point of a health check is to answer, not to
  // crash like the thing it monitors).
  let database: "up" | "down" = "down";
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = "up";
  } catch {
    database = "down";
  }

  // Auth-table existence (only meaningful once the DB answered): missing
  // tables = every sign-in dies with AdapterError until `pnpm db:push`
  // runs. Names/booleans only; null when the database is unreachable.
  const authTables = database === "up" ? await checkAuthTables() : null;

  const latencyMs = Number(process.hrtime.bigint() - started) / 1e6;

  // Cheap filesystem scan (directory listings only) — runs on every probe,
  // so keep it to names. Partial/empty/near-miss entries explain a
  // providers:false row without ever exposing a value.
  const diag = getEnvDiagnostics();

  return NextResponse.json(
    {
      status: database === "up" ? "ok" : "degraded",
      service: "otaku-sync-web",
      // App version from the single source of truth (lib/version.ts) —
      // lets uptime probes and the smoke suite confirm which release is
      // actually serving traffic.
      version: APP_VERSION,
      database,
      // Missing auth tables → sign-in 500s with `relation "users" does not
      // exist` until `pnpm db:push` runs; null when the DB is unreachable.
      authTables:
        authTables === null
          ? null
          : { ok: authTables.ok, missing: [...authTables.missing] },
      // Provider configuration as booleans (never values) — lets external
      // monitors and the extension check which integrations are live.
      providers: {
        google: Boolean(getGoogleCredentials()),
        // Kitsu needs no env keys at all (password grant, lib/kitsu.ts) —
        // the connect route ships with the app, so it is always live.
        kitsu: true,
        // MangaUpdates likewise: no OAuth client exists to register
        // (session JWT via PUT /account/login, lib/mangaupdates.ts).
        mangaupdates: true,
        anilist:
          nonEmpty("ANILIST_CLIENT_ID") && nonEmpty("ANILIST_CLIENT_SECRET"),
        myanimelist: nonEmpty("MAL_CLIENT_ID") && nonEmpty("MAL_CLIENT_SECRET"),
        // Simkl V2 needs the full triple (id + secret + exact redirect).
        simkl:
          nonEmpty("SIMKL_CLIENT_ID") &&
          nonEmpty("SIMKL_CLIENT_SECRET") &&
          nonEmpty("SIMKL_REDIRECT_URI"),
        // Shikimori: same triple rule (confidential client, shikimori.io).
        shikimori:
          nonEmpty("SHIKIMORI_CLIENT_ID") &&
          nonEmpty("SHIKIMORI_CLIENT_SECRET") &&
          nonEmpty("SHIKIMORI_REDIRECT_URI"),
        // MangaBaka: same triple rule (confidential Web client + PKCE,
        // mangabaka.org/my/apps/new).
        mangabaka:
          nonEmpty("MANGABAKA_CLIENT_ID") &&
          nonEmpty("MANGABAKA_CLIENT_SECRET") &&
          nonEmpty("MANGABAKA_REDIRECT_URI"),
        // AnimeOshi: public client — TWO keys only (no secret exists).
        animeoshi:
          nonEmpty("ANIMEOSHI_CLIENT_ID") && nonEmpty("ANIMEOSHI_REDIRECT_URI"),
      },
      // Env discovery: which .env files exist + why a provider is off —
      // half-configured pairs, wrong-name keys, blank template keys, and
      // credential values found outside every .env* file. NAMES and file
      // labels only, never values.
      env: {
        files: diag.files,
        partial: diag.providers
          .filter((p) => p.idSet !== p.secretSet)
          .map((p) => p.id),
        emptyKeys: diag.emptyKeys,
        emptyKeyFiles: diag.emptyKeyFiles,
        nearMiss: diag.nearMiss,
        sweep: diag.sweep,
      },
      // Session-secret state as an ENUM, never the value: "set" when a
      // real AUTH_SECRET is present, "dev-fallback" when it is empty and
      // auth.ts is signing with the local development fallback, "missing"
      // in production (where auth.ts refuses to start — preflight blocks
      // that too). Lets an operator diagnose MissingSecret-class issues
      // from a probe without ever exposing material.
      authSecret: process.env.AUTH_SECRET?.trim()
        ? "set"
        : process.env.NODE_ENV === "production"
          ? "missing"
          : "dev-fallback",
      requestId,
      latencyMs: Math.round(latencyMs * 10) / 10,
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        ...(request.headers.get("x-request-id")
          ? { "x-request-id": request.headers.get("x-request-id")! }
          : {}),
      },
    },
  );
}
