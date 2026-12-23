// apps/web/src/app/auth/error/page.tsx
//
// The page Auth.js redirects to on ANY sign-in failure (auth.ts sets
// `pages: { error: "/auth/error" }`). NextAuth's built-in error screen is
// a bare "Server error — There is a problem with the server configuration.
// Check the server logs" — useless for the two failures this project
// actually hits:
//
//   1. `pnpm db:push` never ran → AdapterError `relation "users" does
//      not exist` (the #1 support case: env keys all fill in, Google
//      consent succeeds, then… "Server error").
//   2. Provider/OAuth misconfiguration → the `error` query param names it.
//
// So this page (a) maps the common codes to plain-language causes, and
// (b) runs the SAME live auth-tables probe as /status and /api/health so
// case 1 diagnoses itself on screen — no log digging. It never exposes
// env values, URLs, or stack traces.
import Link from "next/link";
import { checkAuthTables, databaseTarget } from "@/lib/auth-tables";

export const dynamic = "force-dynamic"; // live table probe, never cached

export const metadata = {
  title: "Sign-in error",
  description: "What went wrong during sign-in and how to fix it.",
};

// Auth.js error codes → (title, what happened, how to fix). Unknown codes
// fall back to a generic entry that still shows the raw code.
const ERROR_INFO: Record<
  string,
  { title: string; cause: string; fix: string }
> = {
  Configuration: {
    title: "Server configuration error",
    cause:
      "Auth.js could not complete the sign-in — most often the database schema was never pushed, so the adapter's first query fails.",
    fix: "Run pnpm db:push once (creates the auth tables), restart the dev server, and try again. If the table check below is green, run pnpm preflight for the next likely cause.",
  },
  AccessDenied: {
    title: "Access denied",
    cause:
      "The provider refused the sign-in (account disabled, or the email/origin is not allowed for this OAuth app).",
    fix: "Check the OAuth consent screen and authorized origins/redirect URIs in the provider's console.",
  },
  OAuthSignin: {
    title: "Could not start sign-in",
    cause:
      "The provider sign-in request failed before leaving this app — usually missing or wrong provider keys.",
    fix: "Run pnpm preflight and fill in the key it names.",
  },
  OAuthCallback: {
    title: "Sign-in callback failed",
    cause:
      "The provider sent the browser back but the exchange failed — redirect URI mismatch or provider keys rotated.",
    fix: "Confirm the authorized redirect URI exactly matches https://<origin>/api/auth/callback/<provider>.",
  },
  OAuthAccountNotLinked: {
    title: "Account already linked differently",
    cause:
      "This email already signs in through another provider, so the new provider cannot claim it.",
    fix: "Sign in with the provider you used before, then link the new one from Settings.",
  },
  Verification: {
    title: "Verification link invalid or expired",
    cause: "The magic/link token was already used or timed out.",
    fix: "Request a fresh sign-in link.",
  },
  Default: {
    title: "Sign-in failed",
    cause: "Auth.js stopped the sign-in flow.",
    fix: "Run pnpm preflight, then check the dev-server terminal for the matching [auth][error] line.",
  },
};

export default async function AuthErrorPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const code = error && ERROR_INFO[error] ? error : "Default";
  const info = ERROR_INFO[code];

  // Same probe as /status: distinguishes "tables missing" (fix: push)
  // from "DB down / tables fine" (fix: preflight + logs).
  const tables = await checkAuthTables();
  // Redacted endpoint (host:port/db/ssl only) for the unreachable box —
  // lets the user compare this server's target with `prisma db push`.
  const dbTarget = databaseTarget();

  // The static Configuration fix assumes the schema is the problem —
  // wrong when the probe says the CONNECTION is the problem (running
  // `pnpm db:push` against an unreachable database just fails the same
  // way). Let the live probe pick the fix so the box never contradicts
  // the diagnosis right above it.
  const fix =
    code === "Configuration" && tables.unreachable
      ? "The database cannot be reached, so the schema cannot be checked yet. Verify DATABASE_URL in apps/web/.env.local (host, port, password, sslmode) — pnpm db:push prints the exact connection error — then restart the dev server."
      : code === "Configuration" && tables.ok
        ? "The auth tables exist, so this failure is not schema: run pnpm preflight, then check the [auth][cause] line in the dev-server terminal."
        : info.fix;

  return (
    <main
      id="main"
      className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8 flex items-start justify-center"
    >
      <div className="w-full max-w-lg mt-8 sm:mt-16">
        <div className="bg-gray-900 border border-red-900 rounded-xl p-6 shadow-xl shadow-black/20">
          <p className="text-xs font-semibold uppercase tracking-wider text-red-400">
            Sign-in error{code !== "Default" ? ` · ${code}` : ""}
          </p>
          <h1 className="text-2xl font-display font-bold tracking-tight mt-1">
            {info.title}
          </h1>
          <p className="text-sm text-gray-400 mt-3">{info.cause}</p>

          {/* ── Live diagnosis: the check that matters most ─────── */}
          <div className="mt-5 rounded-lg border border-gray-800 bg-gray-950 px-4 py-3 text-sm">
            {tables.unreachable ? (
              <p className="text-amber-300">
                Database unreachable — the fix may be connectivity or{" "}
                <code className="font-mono">DATABASE_URL</code>, not schema.
                {dbTarget && (
                  <span className="block mt-1 font-mono text-xs text-amber-400/70 break-all">
                    target: {dbTarget}
                  </span>
                )}
                {tables.reason && (
                  <span className="block mt-1 font-mono text-xs text-amber-400/90 break-all">
                    {tables.reason}
                  </span>
                )}
              </p>
            ) : tables.ok ? (
              <p className="text-emerald-400">
                ✓ Auth tables present (users, accounts, sessions,
                verification_token)
              </p>
            ) : (
              <p className="text-amber-300">
                ✗ Missing tables:{" "}
                <code className="font-mono">{tables.missing.join(", ")}</code> —
                this is why sign-in failed.
              </p>
            )}
          </div>

          <div className="mt-4 bg-gray-950 border border-gray-800 rounded-lg px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Fix
            </p>
            <p className="text-sm text-gray-300 mt-1">
              <code className="font-mono text-indigo-300">{fix}</code>
            </p>
          </div>

          {!tables.ok && !tables.unreachable && (
            <pre className="mt-3 text-xs font-mono text-gray-300 bg-black border border-gray-800 rounded-lg px-3 py-2 overflow-x-auto">
              {`cd <repo> && pnpm db:push && pnpm dev`}
            </pre>
          )}

          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href="/"
              className="text-sm font-semibold bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200 px-4 py-2 rounded-lg transition-colors"
            >
              ← Back to home
            </Link>
            <Link
              href="/status"
              className="text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg transition-colors"
            >
              Full status page
            </Link>
            <a
              href="/api/health"
              target="_blank"
              rel="noreferrer"
              className="text-sm font-semibold text-indigo-400 hover:underline px-2 py-2"
            >
              Raw health JSON ↗
            </a>
          </div>
        </div>

        <p className="text-xs text-gray-600 text-center mt-4">
          Nothing secret is shown here — table names and error codes only.
        </p>
      </div>
    </main>
  );
}
