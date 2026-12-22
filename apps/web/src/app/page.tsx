// apps/web/src/app/page.tsx
//
// Public landing page. Signed-out visitors see the product pitch and the
// sign-in options that this deployment actually has configured; anyone
// with an active session is bounced straight to /dashboard so the page
// doubles as a clean entry point for the app.
//
// Sign-in methods (server-side env reads — booleans only, nothing secret
// escapes to the client):
//   • Google      → NextAuth server action (AUTH_GOOGLE_ID/SECRET — or
//                   the GOOGLE_CLIENT_ID/SECRET aliases; both halves must
//                   exist — see lib/google-keys.ts)
//   • AniList     → /api/connect/anilist     (ANILIST_CLIENT_ID/SECRET)
//                   same flow as "connect tracker", but the callback
//                   provisions a session when the browser is signed out
//   • MyAnimeList → /api/connect/myanimelist (MAL_CLIENT_ID/SECRET)
//   • Kitsu        → POST /api/connect/kitsu (NO keys — Kitsu has no
//                    browser authorization flow at all, so this one is a
//                    credential form; see lib/kitsu.ts for the why)
// A deployment with NO keys shows disabled buttons + setup guidance
// instead of buttons that 500. The zero-method state additionally renders
// an "Env scan" panel (lib/env-scan.ts): which .env files were found,
// which halves are missing/empty, and near-miss key names to rename —
// file labels and key NAMES only, never values.
import { signIn, auth } from "@/auth";
import { getGoogleCredentials } from "@/lib/google-keys";
import { getEnvDiagnostics } from "@/lib/env-scan";
import { KitsuConnectForm } from "@/components/kitsu-connect-form";
import { MangaupdatesConnectForm } from "@/components/mangaupdates-connect-form";
import { redirect } from "next/navigation";
import Link from "next/link";

// Feature highlights rendered on the landing card. Kept as data so copy
// changes never touch markup structure.
const FEATURES = [
  {
    title: "Ten trackers, one hub",
    body: "AniList, MyAnimeList, Kitsu, Simkl, Shikimori, and more — connect them once and keep them in step.",
  },
  {
    title: "Offline-first",
    body: "Log episodes and chapters from your phone or desktop without a connection; changes reconcile by timestamp when you're back online.",
  },
  {
    title: "Conflict-safe",
    body: "Per-field merge rules mean a chapter update on mobile never clobbers an episode update on desktop.",
  },
] as const;

// Which sign-in buttons does THIS deployment render? Evaluated once per
// request on the server; only these booleans reach the client. Google
// goes through lib/google-keys.ts so the button can never appear for a
// half-configured credential (ID without secret used to 500 at callback).
// AniList/MAL trim whitespace — a stray space in the env file must not
// render a button that fails at the token exchange.
const googleOn = Boolean(getGoogleCredentials());
const anilistOn = Boolean(
  process.env.ANILIST_CLIENT_ID?.trim() &&
  process.env.ANILIST_CLIENT_SECRET?.trim(),
);
const malOn = Boolean(
  process.env.MAL_CLIENT_ID?.trim() && process.env.MAL_CLIENT_SECRET?.trim(),
);
// Simkl AUTH V2 needs client_id + client_secret + an exact redirect URI
// (see lib/simkl.ts) — all three or the consent bounce can never return.
const simklOn = Boolean(
  process.env.SIMKL_CLIENT_ID?.trim() &&
  process.env.SIMKL_CLIENT_SECRET?.trim() &&
  process.env.SIMKL_REDIRECT_URI?.trim(),
);
// Shikimori — confidential OAuth client on the canonical shikimori.io
// host: client_id + client_secret + an exact redirect URI (see
// lib/shikimori.ts), or the consent bounce can never return.
const shikimoriOn = Boolean(
  process.env.SHIKIMORI_CLIENT_ID?.trim() &&
  process.env.SHIKIMORI_CLIENT_SECRET?.trim() &&
  process.env.SHIKIMORI_REDIRECT_URI?.trim(),
);
// MangaBaka — confidential OAuth Web client with PKCE S256 (see
// lib/mangabaka.ts): client_id + client_secret + an exact redirect
// URI, or the consent bounce can never return.
const mangabakaOn = Boolean(
  process.env.MANGABAKA_CLIENT_ID?.trim() &&
  process.env.MANGABAKA_CLIENT_SECRET?.trim() &&
  process.env.MANGABAKA_REDIRECT_URI?.trim(),
);
// AnimeOshi — PUBLIC OAuth client with PKCE S256 (see
// lib/animeoshi.ts): client_id + an exact redirect URI. There is no
// client secret — AnimeOshi issues client_ids to partners/teams.
const animeoshiOn = Boolean(
  process.env.ANIMEOSHI_CLIENT_ID?.trim() &&
  process.env.ANIMEOSHI_REDIRECT_URI?.trim(),
);
const methodCount = [
  googleOn,
  anilistOn,
  malOn,
  simklOn,
  shikimoriOn,
  mangabakaOn,
  animeoshiOn,
].filter(Boolean).length;

export default async function Home({
  searchParams,
}: {
  // Next 15+ exposes searchParams as a Promise in server components.
  // connectError: flash from POST /api/connect/{kitsu,mangaupdates}
  // after a failed credential exchange (generic — never a provider
  // payload).
  searchParams: Promise<{ from?: string; connectError?: string }>;
}) {
  const session = await auth();
  const { from, connectError } = await searchParams;

  // Bounce to the dashboard ONLY on a complete session (id present).
  // Two loop-breakers (production saw ERR_TOO_MANY_REDIRECTS at
  // /dashboard when these were missing):
  //   1. a session WITHOUT user.id renders this page instead of bouncing;
  //   2. when we just arrived from the dashboard (?from=dashboard), never
  //      bounce back — the pair of redirects is the cycle itself.
  if (session?.user?.id && from !== "dashboard") {
    redirect("/dashboard");
  }

  // Shared button chrome — one class string so every provider button is
  // identical in shape (focus ring, press state, mobile full-width).
  const btnBase =
    "w-full flex items-center justify-center px-6 py-3 rounded-xl font-semibold transition-all shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-900 active:scale-[0.99]";

  // Diagnostics ONLY in the zero-method state — the common visitor never
  // pays for the filesystem scan, and the operator who needs it gets
  // concrete facts ("found repo-root .env.local — ANILIST_CLIENT_ID set,
  // ANILIST_CLIENT_SECRET missing") instead of a generic hint.
  const diag = methodCount === 0 ? getEnvDiagnostics() : null;
  const partial = diag?.providers.filter((p) => p.idSet || p.secretSet) ?? [];

  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center justify-center bg-gray-950 text-gray-100 p-4"
    >
      <div className="text-center max-w-md w-full bg-gray-900 border border-gray-800 p-6 sm:p-8 rounded-2xl shadow-xl">
        {/* Brand wordmark — indigo gradient per the design system */}
        <h1 className="text-4xl font-display font-extrabold tracking-tight bg-gradient-to-r from-indigo-500 to-indigo-400 bg-clip-text text-transparent mb-2">
          Otaku Sync
        </h1>
        <p className="text-gray-400 text-sm mb-8">
          Synchronize your anime watching and manga reading progress across
          every platform seamlessly.
        </p>

        {/* Feature highlights — quick value prop above the fold */}
        <ul className="space-y-3 text-left mb-8">
          {FEATURES.map((feature) => (
            <li
              key={feature.title}
              className="flex gap-3 items-start bg-gray-950/60 border border-gray-800 rounded-lg p-3"
            >
              {/* Accent dot — emerald is the design-system accent color */}
              <span
                aria-hidden
                className="mt-1.5 w-2 h-2 rounded-full bg-emerald-500 shrink-0"
              />
              <span>
                <span className="block text-sm font-semibold text-gray-200">
                  {feature.title}
                </span>
                <span className="block text-xs text-gray-500 mt-0.5">
                  {feature.body}
                </span>
              </span>
            </li>
          ))}
        </ul>

        {/* ── Sign-in options ─────────────────────────────────────────── */}
        {/* Kitsu exchange failed (wrong password, rate limit, provider
            down) — the route flashed ?connectError=kitsu back here. */}
        {connectError === "kitsu" && (
          <p
            role="alert"
            className="text-xs leading-relaxed bg-red-950/60 border border-red-900 text-red-300 rounded-lg px-3 py-2 text-left"
          >
            Kitsu sign-in didn&apos;t work — check your Kitsu email/username and
            password and try again. (Repeated attempts are rate-limited for a
            minute.)
          </p>
        )}
        {/* AnimeOshi exchange failed (bad code/state, provider down) —
            the callback answered with a JSON error; the more common
            misconfig (missing ANIMEOSHI_* keys) is covered by the
            setup matrix. Kept for parity with the other OAuth flashes. */}
        {connectError === "animeoshi" && (
          <p
            role="alert"
            className="text-xs leading-relaxed bg-red-950/60 border border-red-900 text-red-300 rounded-lg px-3 py-2 text-left"
          >
            AnimeOshi sign-in was interrupted — try again. (Repeated attempts
            are rate-limited for a minute.)
          </p>
        )}
        {/* MangaBaka exchange failed (bad code/state, provider down) —
            the callback answered with a JSON error; the more common
            misconfig (missing MANGABAKA_* keys) is covered by the
            setup matrix. Kept for parity with the other OAuth flashes
            if a future callback redirects here instead. */}
        {connectError === "mangabaka" && (
          <p
            role="alert"
            className="text-xs leading-relaxed bg-red-950/60 border border-red-900 text-red-300 rounded-lg px-3 py-2 text-left"
          >
            MangaBaka sign-in was interrupted — try again. (Repeated attempts
            are rate-limited for a minute.)
          </p>
        )}
        {/* MangaUpdates login failed (wrong credentials, rate limit,
            provider down) — POST /api/connect/mangaupdates flashed it. */}
        {connectError === "mangaupdates" && (
          <p
            role="alert"
            className="text-xs leading-relaxed bg-red-950/60 border border-red-900 text-red-300 rounded-lg px-3 py-2 text-left"
          >
            MangaUpdates sign-in didn&apos;t work — check your username and
            password and try again. (Repeated attempts are rate-limited for a
            minute.)
          </p>
        )}
        <div className="space-y-3">
          {/* Google — NextAuth server action, only when provider keys
              exist: an unconfigured provider answers 500 on
              /api/auth/signin/google. */}
          {googleOn && (
            <form
              action={async () => {
                "use server";
                await signIn("google");
              }}
            >
              <button
                type="submit"
                className={`${btnBase} bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-900/30 focus-visible:ring-indigo-400`}
              >
                <span>Sign in with Google</span>
              </button>
            </form>
          )}

          {/* AniList — plain <a>: the route redirects off-origin to the
              provider consent screen (next/link would prefetch it). */}
          {anilistOn && (
            <a
              href="/api/connect/anilist"
              className={`${btnBase} bg-sky-600 hover:bg-sky-500 text-white shadow-sky-900/30 focus-visible:ring-sky-400`}
            >
              <span>Continue with AniList</span>
            </a>
          )}

          {/* MyAnimeList — same bridge pattern as AniList (PKCE). */}
          {malOn && (
            <a
              href="/api/connect/myanimelist"
              className={`${btnBase} bg-blue-700 hover:bg-blue-600 text-white shadow-blue-900/30 focus-visible:ring-blue-400`}
            >
              <span>Continue with MyAnimeList</span>
            </a>
          )}

          {/* Simkl — OAuth V2 (PKCE) via simkl.com consent → api.simkl.com
              token exchange; needs SIMKL_CLIENT_ID/SECRET/REDIRECT_URI. */}
          {simklOn && (
            <a
              href="/api/connect/simkl"
              className={`${btnBase} bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-900/30 focus-visible:ring-emerald-400`}
            >
              <span>Continue with Simkl</span>
            </a>
          )}

          {/* Shikimori — confidential OAuth client (PKCE) via the
              shikimori.io consent page → shikimori.io/oauth/token
              exchange with a mandatory User-Agent; needs
              SHIKIMORI_CLIENT_ID/SECRET/REDIRECT_URI. */}
          {shikimoriOn && (
            <a
              href="/api/connect/shikimori"
              className={`${btnBase} bg-purple-600 hover:bg-purple-500 text-white shadow-purple-900/30 focus-visible:ring-purple-400`}
            >
              <span>Continue with Shikimori</span>
            </a>
          )}

          {/* MangaBaka — confidential OAuth client (PKCE S256) via the
              mangabaka.org consent page → token exchange; needs
              MANGABAKA_CLIENT_ID/SECRET/REDIRECT_URI. */}
          {mangabakaOn && (
            <a
              href="/api/connect/mangabaka"
              className={`${btnBase} bg-teal-600 hover:bg-teal-500 text-white shadow-teal-900/30 focus-visible:ring-teal-400`}
            >
              <span>Continue with MangaBaka</span>
            </a>
          )}

          {/* AnimeOshi — public OAuth client (PKCE S256) via the
              animeoshi.com consent page → token exchange; needs
              ANIMEOSHI_CLIENT_ID + ANIMEOSHI_REDIRECT_URI (no secret). */}
          {animeoshiOn && (
            <a
              href="/api/connect/animeoshi"
              className={`${btnBase} bg-red-600 hover:bg-red-500 text-white shadow-red-900/30 focus-visible:ring-red-400`}
            >
              <span>Continue with AnimeOshi</span>
            </a>
          )}

          {/* Kitsu — always rendered: needs NO API keys (password grant,
              see lib/kitsu.ts), so it also keeps a fresh clone usable
              before any AniList/MAL/Google keys exist. */}
          <KitsuConnectForm variant="landing" triggerClassName={btnBase} />

          {/* MangaUpdates — always rendered for the same reason: no OAuth
              client registration exists (session JWT via PUT
              /account/login, see lib/mangaupdates.ts). */}
          <MangaupdatesConnectForm
            variant="landing"
            triggerClassName={btnBase}
          />

          {/* Nothing configured — disabled buttons + guidance. The copy
              is deliberately instructional (not an error): no keys are
              a fresh-clone state, not a fault. */}
          {methodCount === 0 && (
            <>
              <button
                type="button"
                disabled
                aria-disabled="true"
                className={`${btnBase} bg-gray-800 text-gray-500 border border-gray-700 cursor-not-allowed shadow-none`}
              >
                <span>Sign in with Google</span>
              </button>
              <p className="text-xs leading-relaxed bg-amber-950/50 border border-amber-900 text-amber-300 rounded-lg px-3 py-2 text-left">
                No sign-in method is configured yet — this is expected on a
                fresh clone. Follow the{" "}
                <a
                  href="https://github.com/Ajxrhaider/otaku-Sync#get-your-api-keys"
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold underline decoration-amber-600 underline-offset-2 hover:text-amber-100"
                >
                  Get your API keys
                </a>{" "}
                guide in the docs, then add AniList (easiest), MyAnimeList, or
                Google keys to <code className="font-mono">.env.local</code> (in{" "}
                <code className="font-mono">apps/web/</code> or the repo root —
                both work) and restart the dev server — or skip keys entirely
                and use <strong>Continue with Kitsu</strong> or{" "}
                <strong>Continue with MangaUpdates</strong> above, which need
                none.
              </p>

              {/* ── Env scan panel ────────────────────────────────── */}
              {/* Turns "it still doesn't work" into a precise diagnosis:
                  which files exist, which halves are missing or empty,
                  and wrong key names to rename. Names only — no values
                  ever reach the browser. */}
              {diag && (
                <div className="text-[11px] leading-relaxed bg-gray-950/70 border border-gray-800 text-gray-400 rounded-lg px-3 py-2 text-left space-y-1">
                  <p className="font-semibold text-gray-300">Env scan</p>
                  <p>
                    {diag.files.length > 0
                      ? `Files found: ${diag.files.join(", ")}`
                      : "No .env files found in apps/web/ or the repo root — copy apps/web/.env.example to .env.local."}
                  </p>
                  {partial.length === 0 && diag.emptyKeys.length === 0 && (
                    <p>
                      No AniList, MyAnimeList, or Google keys are set in the
                      merged view.
                    </p>
                  )}
                  {partial.map((p) => (
                    <p key={p.id}>
                      {p.label}:{" "}
                      {p.idSet && !p.secretSet
                        ? `${p.idKey} is set but ${p.secretKey} is missing or empty.`
                        : !p.idSet && p.secretSet
                          ? `${p.secretKey} is set but ${p.idKey} is missing or empty.`
                          : "both halves set — provider not active."}
                    </p>
                  ))}
                  {diag.emptyKeys.length > 0 && (
                    <p>
                      The env files are still templates — paste real values
                      after each <code className="font-mono">=</code> (double
                      quotes are fine) and restart the dev server:
                    </p>
                  )}
                  {diag.emptyKeys.map((key) => (
                    <p key={key}>
                      <code className="font-mono">{key}</code> is present but
                      empty
                      {diag.emptyKeyFiles[key]?.length
                        ? ` (in ${diag.emptyKeyFiles[key].join(", ")})`
                        : ""}
                      .
                    </p>
                  ))}
                  {diag.nearMiss.map((n) => (
                    <p key={n.found}>
                      Found <code className="font-mono">{n.found}</code> —
                      rename it to{" "}
                      <code className="font-mono">{n.suggest}</code>.
                    </p>
                  ))}
                  {/* Keys found OUTSIDE every .env* file — the "my keys
                      are in the root of the repo" case where they live
                      in a .txt/.json/backup the app never reads. */}
                  {diag.sweep.map((hit) => (
                    <p key={hit.file} className="text-amber-400/90">
                      Values for{" "}
                      {hit.keys.map((k, i) => (
                        <span key={k}>
                          {i > 0 && ", "}
                          <code className="font-mono">{k}</code>
                        </span>
                      ))}{" "}
                      found in <code className="font-mono">{hit.file}</code> —
                      the app only reads .env* files. Copy the values into{" "}
                      <code className="font-mono">apps/web/.env.local</code> and
                      restart.
                    </p>
                  ))}
                </div>
              )}
            </>
          )}

          {/* Google off but other methods work — quiet hint, not a
              warning: the deployment is fully usable without Google. */}
          {methodCount > 0 && !googleOn && (
            <p className="text-[11px] text-gray-600 leading-relaxed">
              Google sign-in is optional — set{" "}
              <code className="font-mono text-gray-500">AUTH_GOOGLE_ID</code>/
              <code className="font-mono text-gray-500">
                AUTH_GOOGLE_SECRET
              </code>{" "}
              (or the{" "}
              <code className="font-mono text-gray-500">GOOGLE_CLIENT_*</code>{" "}
              aliases) to add it (docs guide).
            </p>
          )}
        </div>

        <p className="text-xs text-gray-600 mt-4">
          Free and open source · Works on desktop and mobile viewports
        </p>
      </div>

      {/* Footer — quiet utility links (internal routes → Next Link) */}
      <footer className="mt-8 text-xs text-gray-600 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <Link href="/status" className="hover:text-gray-400 transition-colors">
          Status
        </Link>
        <span aria-hidden>·</span>
        <a
          href="https://github.com/Ajxrhaider/otaku-Sync#readme"
          target="_blank"
          rel="noreferrer"
          className="hover:text-gray-400 transition-colors"
        >
          Docs
        </a>
        <span aria-hidden>·</span>
        <a
          href="https://github.com/Ajxrhaider/otaku-Sync"
          target="_blank"
          rel="noreferrer"
          className="hover:text-gray-400 transition-colors"
        >
          GitHub
        </a>
        <span aria-hidden>·</span>
        <span>AniList · MyAnimeList · Kitsu · Simkl · Shikimori</span>
      </footer>
    </main>
  );
}
