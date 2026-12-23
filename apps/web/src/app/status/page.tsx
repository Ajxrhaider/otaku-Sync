// apps/web/src/app/status/page.tsx
//
// Public system-status page — the human-readable companion to
// GET /api/health. No session required (uptime monitors, curious users,
// and the operator mid-setup all land here). Renders:
//   • overall badge      — Operational (database reachable) / Degraded
//   • service cards      — version, uptime, database latency
//   • setup matrix       — which provider keys this deployment has
//                          (shared booleans from lib/setup-status.ts)
//   • raw JSON link      — /api/health for machines
// Everything is computed at request time; no caching so the badge is
// never stale (same reasoning as the health route's no-store header).
import Link from "next/link";
import { APP_VERSION } from "@/lib/version";
import { SETUP_STATUS } from "@/lib/setup-status";
import { probeDatabase } from "@/lib/status-probe";
import { getEnvDiagnostics } from "@/lib/env-scan";
import { checkAuthTables, databaseTarget } from "@/lib/auth-tables";
import { probeLibraryStorage } from "@/lib/library/store";

export const dynamic = "force-dynamic"; // always probe fresh — never cache

export const metadata = {
  title: "Status",
  description:
    "Live system status for Otaku Sync — service, database, and provider configuration.",
};

// Compact uptime renderer: 3d 4h / 12h 5m / 4m 12s — readable at a
// glance without pretending to be a monitoring product.
function formatUptime(totalSeconds: number): string {
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

// Small helper component for the env-discovery footer inside the
// provider card. Kept separate so the main render stays readable; reads
// the same lib/env-scan diagnostics as the landing page and health route.
function EnvScanPanel() {
  const diag = getEnvDiagnostics();
  const partial = diag.providers.filter((p) => p.idSet !== p.secretSet);

  return (
    <div className="mt-4 pt-4 border-t border-gray-800 text-xs text-gray-500 space-y-1">
      <p className="font-semibold text-gray-400">Env scan</p>
      <p>
        {diag.files.length > 0
          ? `Files: ${diag.files.join(", ")}`
          : "No .env files found in apps/web/ or the repo root."}
      </p>
      {partial.map((p) => (
        <p key={p.id} className="text-amber-500/90">
          {p.label}:{" "}
          {p.idSet
            ? `${p.idKey} set, ${p.secretKey} missing/empty`
            : `${p.secretKey} set, ${p.idKey} missing/empty`}
        </p>
      ))}
      {diag.emptyKeys.map((key) => (
        <p key={key} className="text-amber-500/90">
          {key} is present but empty
          {diag.emptyKeyFiles[key]?.length
            ? ` (in ${diag.emptyKeyFiles[key].join(", ")})`
            : ""}
          .
        </p>
      ))}
      {diag.nearMiss.map((n) => (
        <p key={n.found} className="text-amber-500/90">
          {n.found} found — rename to {n.suggest}.
        </p>
      ))}
      {diag.sweep.map((hit) => (
        <p key={hit.file} className="text-amber-500/90">
          {hit.keys.join(", ")} found in {hit.file} — copy the values into an
          .env* file.
        </p>
      ))}
    </div>
  );
}

export default async function StatusPage() {
  // Probe via lib/status-probe (kept out of the render scope — React's
  // purity lint forbids performance.now() inside components; a status
  // page that 500s during an outage is worse than useless anyway).
  const {
    database,
    latencyMs,
    reason: dbReason,
    dbBytes,
  } = await probeDatabase();
  // Redacted endpoint (host:port/db/ssl only) — see lib/auth-tables.
  const dbTarget = databaseTarget();
  // Missing auth tables turn every sign-in into NextAuth's bare "Server
  // error" — surface the actual cause (and the one-command fix) here,
  // where operators already look. Never throws; unreachable → no banner.
  const authTables = database === "up" ? await checkAuthTables() : null;
  // Library tables are additive (turn 36) — a deployment that hasn't run
  // db:push since then still works everywhere except /library; say so.
  const libraryReady = database === "up" ? await probeLibraryStorage() : null;

  const operational = database === "up";
  const configuredCount = SETUP_STATUS.filter((row) => row.ok).length;

  return (
    <main
      id="main"
      className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8"
    >
      <div className="max-w-2xl mx-auto">
        {/* ── Header ─────────────────────────────────────────────── */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-5 mb-6">
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">
            System status
          </h1>
          <Link
            href="/"
            className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
          >
            ← Home
          </Link>
        </header>

        {/* ── Overall badge ──────────────────────────────────────── */}
        <div
          role="status"
          className={`flex items-center gap-3 rounded-xl border px-4 py-4 mb-6 shadow-xl shadow-black/20 ${
            operational
              ? "bg-emerald-950/50 border-emerald-800"
              : "bg-red-950/50 border-red-900"
          }`}
        >
          {/* Animated dot: green pulse when healthy, solid red when not */}
          <span
            aria-hidden
            className={`w-3 h-3 rounded-full shrink-0 ${
              operational ? "bg-emerald-500 animate-pulse" : "bg-red-500"
            }`}
          />
          <div>
            <p
              className={`font-semibold ${
                operational ? "text-emerald-300" : "text-red-300"
              }`}
            >
              {operational
                ? "All systems operational"
                : "Degraded — database unreachable"}
            </p>
            {!operational && dbReason && (
              <p className="text-xs text-amber-400/90 mt-0.5 font-mono break-all">
                {dbReason}
              </p>
            )}
            <p className="text-xs text-gray-500 mt-0.5">
              Live probe of this instance · updated on every page load
            </p>
          </div>
        </div>

        {/* ── Auth-tables warning ─────────────────────────────────── */}
        {/* Only renders when the DB answers but `pnpm db:push` never ran
            — the exact state behind NextAuth's unhelpful "Server error"
            on the sign-in callback. Names + the one-command fix. */}
        {authTables && !authTables.ok && !authTables.unreachable && (
          <div
            role="alert"
            className="bg-amber-950/50 border border-amber-800 rounded-xl px-4 py-4 mb-6 shadow-xl shadow-black/20 text-sm"
          >
            <p className="font-semibold text-amber-300">
              Auth tables missing: {authTables.missing.join(", ")}
            </p>
            <p className="text-amber-200/80 mt-1">
              The database was never seeded with the schema — every sign-in will
              fail with{" "}
              <code className="font-mono">
                relation &quot;users&quot; does not exist
              </code>{" "}
              until you run <code className="font-mono">pnpm db:push</code> once
              (from the repo root), then restart the dev server.
            </p>
          </div>
        )}

        {/* ── Library storage readiness ────────────────────────────── */}
        {/* Additive tables from the library service: green when migrated,
            amber with the one-command fix when not. Never throws. */}
        {libraryReady !== null && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 mb-6 text-sm shadow-xl shadow-black/20 ${
              libraryReady
                ? "bg-emerald-950/40 border-emerald-900 text-emerald-300"
                : "bg-amber-950/50 border-amber-800 text-amber-200"
            }`}
          >
            <span className="font-semibold">
              {libraryReady
                ? "Library storage: ready"
                : "Library storage: not migrated yet"}
            </span>
            {!libraryReady && (
              <span className="block mt-1 text-amber-200/80">
                The record tables (LibraryEntry, per-platform snapshots) need{" "}
                <code className="font-mono">pnpm db:push</code> — run it once
                and restart; every other feature keeps working meanwhile.
              </span>
            )}
          </div>
        )}

        {/* ── Service cards ──────────────────────────────────────── */}
        {/* Three at-a-glance facts; grid stacks to one column on phones */}
        <section
          aria-label="Service details"
          className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6"
        >
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 shadow-xl shadow-black/20">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Version
            </p>
            <p className="text-lg font-mono font-bold text-gray-100 mt-1">
              {APP_VERSION}
            </p>
          </div>
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 shadow-xl shadow-black/20">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Uptime
            </p>
            <p className="text-lg font-bold text-gray-100 mt-1">
              {formatUptime(process.uptime())}
            </p>
          </div>
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 shadow-xl shadow-black/20">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Database
            </p>
            <p
              className={`text-lg font-bold mt-1 ${
                database === "up" ? "text-emerald-400" : "text-red-400"
              }`}
            >
              {database === "up"
                ? `Up${latencyMs !== null ? ` · ${latencyMs} ms` : ""}`
                : "Down"}
            </p>
            {/* Which endpoint THIS server actually dials — host:port, db
                and sslmode only (never user/password). Shown even when up
                so operators can confirm the server and `prisma db push`
                target the same place; wraps safely on narrow screens. */}
            {dbBytes != null && (
              <p className="text-xs text-gray-500 mt-0.5">
                {(dbBytes / (1024 * 1024)).toFixed(1)} MB stored — answers
                “database storage full?”
              </p>
            )}
            <p className="text-xs text-gray-500 mt-1 font-mono break-all">
              {dbTarget ?? "DATABASE_URL not set"}
            </p>
          </div>
        </section>

        {/* ── Provider configuration matrix ──────────────────────── */}
        {/* Booleans only (lib/setup-status.ts) — shows operators what
            still needs registering without leaking any secret. */}
        <section className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6 shadow-xl shadow-black/20">
          <h2 className="text-lg font-semibold text-gray-200 mb-1">
            Provider configuration
          </h2>
          <p className="text-sm text-gray-400 mb-4">
            {configuredCount} of {SETUP_STATUS.length} integrations configured
            on this deployment.
          </p>
          <ul className="space-y-2">
            {SETUP_STATUS.map((row) => (
              <li
                key={row.label}
                className="flex items-center justify-between gap-3 bg-gray-950 border border-gray-800 rounded-lg px-4 py-3 text-sm"
              >
                <span className="text-gray-300">{row.label}</span>
                <span
                  className={`flex items-center gap-2 font-semibold ${
                    row.ok ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`w-2 h-2 rounded-full ${
                      row.ok ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {row.ok ? "Configured" : "Not configured"}
                </span>
              </li>
            ))}
          </ul>

          {/* ── Env discovery ─────────────────────────────────────── */}
          {/* Which .env files this process actually sees + the concrete
              reason a row above is "Not configured" (half pair, empty
              key, wrong name). File labels and key NAMES only — same
              data as /api/health's env block, rendered for humans. */}
          <EnvScanPanel />
        </section>

        {/* ── Links ──────────────────────────────────────────────── */}
        <section className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 shadow-xl shadow-black/20">
          <h2 className="text-lg font-semibold text-gray-200 mb-3">More</h2>
          <ul className="text-sm space-y-2">
            <li>
              <a
                href="/api/health"
                target="_blank"
                rel="noreferrer"
                className="text-indigo-400 hover:underline"
              >
                Raw JSON health report ↗
              </a>
              <span className="text-gray-600"> — for monitors and scripts</span>
            </li>
            <li>
              <a
                href="https://github.com/Ajxrhaider/otaku-Sync#get-your-api-keys"
                target="_blank"
                rel="noreferrer"
                className="text-indigo-400 hover:underline"
              >
                Get your API keys ↗
              </a>
              <span className="text-gray-600">
                {" "}
                — configure anything marked “Not configured” above
              </span>
            </li>
          </ul>
        </section>

        {/* ── Footer ─────────────────────────────────────────────── */}
        <footer className="mt-8 text-xs text-gray-600 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <Link href="/" className="hover:text-gray-400 transition-colors">
            Home
          </Link>
          <span aria-hidden>·</span>
          <Link
            href="/dashboard"
            className="hover:text-gray-400 transition-colors"
          >
            Dashboard
          </Link>
          <span aria-hidden>·</span>
          <a
            href="https://github.com/Ajxrhaider/otaku-Sync"
            target="_blank"
            rel="noreferrer"
            className="hover:text-gray-400 transition-colors"
          >
            GitHub
          </a>
        </footer>
      </div>
    </main>
  );
}
