// apps/web/src/app/api/health/route.ts
//
// Liveness/readiness endpoint (voix-erp-style health contract):
//   200 + { status: "ok" }        → process up AND database reachable
//   200 + { status: "degraded" }  → process up, database unreachable
// Never exposes env values, connection strings, or stack traces — safe to
// probe from uptime monitors and Vercel deployment checks.
import { NextResponse } from "next/server";
import { prisma } from "@otaku-sync/db";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic"; // never cached by the router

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

  const latencyMs = Number(process.hrtime.bigint() - started) / 1e6;

  return NextResponse.json(
    {
      status: database === "up" ? "ok" : "degraded",
      service: "otaku-sync-web",
      // App version from the single source of truth (lib/version.ts) —
      // lets uptime probes and the smoke suite confirm which release is
      // actually serving traffic.
      version: APP_VERSION,
      database,
      // Provider configuration as booleans (never values) — lets external
      // monitors and the extension check which integrations are live.
      providers: {
        google: Boolean(
          process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET,
        ),
        anilist: Boolean(
          process.env.ANILIST_CLIENT_ID && process.env.ANILIST_CLIENT_SECRET,
        ),
        myanimelist: Boolean(
          process.env.MAL_CLIENT_ID && process.env.MAL_CLIENT_SECRET,
        ),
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
