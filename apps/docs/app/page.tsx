// apps/docs/app/page.tsx
//
// Otaku Sync documentation home — replaces the Turborepo template landing
// with real project docs: quickstart, command reference, monorepo map,
// environment variables, API surface, and the rules that keep contributions
// consistent (Prisma 7, RSC redirect rule, design system).

const COMMANDS: Array<{ cmd: string; what: string }> = [
  { cmd: "pnpm install", what: "Install every workspace dependency" },
  {
    cmd: "pnpm preflight",
    what: "Preflight check: env vars, generated client, Node version (--fix auto-repairs)",
  },
  {
    cmd: "pnpm verify",
    what: "Full local gate: format + preflight + types + lint + test + build",
  },
  {
    cmd: "pnpm db:generate",
    what: "Regenerate the Prisma 7 client (auto-runs inside dev/build)",
  },
  {
    cmd: "pnpm dev",
    what: "Web on :3000 + docs on :3001 (extension excluded — see dev:ext)",
  },
  { cmd: "pnpm dev:ext", what: "Browser-extension watcher only (Plasmo)" },
  {
    cmd: "pnpm dev:all",
    what: "Every dev task, including the extension watcher",
  },
  {
    cmd: "pnpm check-types",
    what: "Type-check every workspace with TypeScript",
  },
  {
    cmd: "pnpm test",
    what: "Run the test suites (node:test — sync-core has 23 specs)",
  },
  { cmd: "pnpm lint", what: "ESLint across the monorepo" },
  { cmd: "pnpm build", what: "Production build for every app and package" },
  {
    cmd: "pnpm --filter @otaku-sync/db push",
    what: "Push schema.prisma changes to Postgres (run only when the schema changes)",
  },
];

const ENV_VARS: Array<{ key: string; purpose: string }> = [
  {
    key: "NEXT_PUBLIC_APP_URL",
    purpose: "Public origin — used to build OAuth redirect URIs",
  },
  {
    key: "AUTH_SECRET",
    purpose: "NextAuth session signing key (openssl rand -base64 32)",
  },
  {
    key: "AUTH_URL",
    purpose: "NextAuth canonical origin — required on Vercel, optional locally",
  },
  {
    key: "DATABASE_URL",
    purpose: "Postgres connection string (Neon or local)",
  },
  {
    key: "AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET",
    purpose: "Google sign-in OAuth client",
  },
  {
    key: "ANILIST_CLIENT_ID / ANILIST_CLIENT_SECRET",
    purpose: "AniList connect flow",
  },
  {
    key: "MAL_CLIENT_ID / MAL_CLIENT_SECRET / MAL_REDIRECT_URI",
    purpose: "MyAnimeList connect flow (PKCE)",
  },
  {
    key: "KITSU_CLIENT_ID / KITSU_CLIENT_SECRET (optional)",
    purpose:
      "Kitsu connect — needs NO keys at all (password grant; set both only with your own Kitsu app registration)",
  },
  {
    key: "SIMKL_CLIENT_ID / SIMKL_CLIENT_SECRET / SIMKL_REDIRECT_URI",
    purpose:
      "Simkl OAuth V2 connect (PKCE S256; register at simkl.com/settings/developer, redirect URI exact-match)",
  },
  {
    key: "SHIKIMORI_CLIENT_ID / SHIKIMORI_CLIENT_SECRET / SHIKIMORI_REDIRECT_URI",
    purpose:
      "Shikimori OAuth2 connect — confidential client on shikimori.io (register at shikimori.io/oauth/applications, scope user_rates, mandatory User-Agent, ~1-day tokens auto-rotated)",
  },
  {
    key: "MANGABAKA_CLIENT_ID / MANGABAKA_CLIENT_SECRET / MANGABAKA_REDIRECT_URI",
    purpose:
      "MangaBaka OAuth connect — confidential Web client with PKCE S256 (register at mangabaka.org/my/apps/new; scopes openid/profile/library.read/offline_access, 7-day tokens, rotating refresh)",
  },
  {
    key: "ANIMEOSHI_CLIENT_ID / ANIMEOSHI_REDIRECT_URI",
    purpose:
      "AnimeOshi OAuth connect — PUBLIC client + PKCE S256, no secret, no scope param (client_id issued by the AnimeOshi team; identity via external/profile, refresh on 401)",
  },
  {
    key: "MangaUpdates — none needed",
    purpose:
      "MU has no OAuth client registration; the form exchanges username+password server-side for a session JWT (PUT /v1/account/login; password never stored; shares the member's website session)",
  },
];

const ROUTES: Array<{ route: string; purpose: string }> = [
  {
    route: "GET /",
    purpose: "Landing page (signed-in users bounce to /dashboard)",
  },
  {
    route: "GET /dashboard",
    purpose: "Linked trackers, developer tools, sync audit feed",
  },
  {
    route: "GET /status",
    purpose: "Public system status page (badge, uptime, setup matrix)",
  },
  {
    route: "GET /api/health",
    purpose: "Liveness/readiness probe (200 ok | 200 degraded)",
  },
  {
    route: "GET /api/auth/session",
    purpose: "Session snapshot for the client",
  },
  {
    route: "GET /api/credentials",
    purpose: "Linked trackers for the signed-in user",
  },
  {
    route: "POST /api/credentials/test",
    purpose:
      "Verify a stored tracker token (AniList Viewer / MAL users/me / Kitsu self)",
  },
  {
    route: "POST /api/connect/kitsu",
    purpose:
      "Kitsu sign-in + link (no consent screen exists — password grant exchange)",
  },
  {
    route: "POST /api/sync",
    purpose: "Webhook-style episode push to AniList (extension)",
  },
  {
    route: "GET /api/sync/history",
    purpose: "10 most recent SyncActivity rows",
  },
  {
    route: "GET|POST|DELETE /api/sync/queue",
    purpose: "Offline queue demo (sync-core validation + resolution)",
  },
  {
    route: "GET /api/connect/anilist[/callback]",
    purpose: "AniList OAuth start / exchange",
  },
  {
    route: "GET /api/connect/myanimelist[/callback]",
    purpose: "MyAnimeList OAuth start / exchange (state + PKCE)",
  },
  {
    route: "GET /api/connect/simkl[/callback]",
    purpose: "Simkl OAuth V2 start / exchange (PKCE S256 + refresh pair)",
  },
  {
    route: "GET /api/connect/shikimori[/callback]",
    purpose:
      "Shikimori OAuth2 start / exchange (confidential client + PKCE S256, refresh rotation)",
  },
  {
    route: "GET /api/connect/mangabaka[/callback]",
    purpose:
      "MangaBaka OAuth start / exchange (confidential Web client + PKCE S256, rotating refresh with retired-token protection)",
  },
  {
    route: "GET /api/connect/animeoshi[/callback]",
    purpose:
      "AnimeOshi OAuth start / exchange (public client + PKCE S256, no scope, refresh-on-401)",
  },
  {
    route: "POST /api/connect/mangaupdates",
    purpose:
      "MangaUpdates credential exchange (session JWT, dual-purpose, no OAuth client)",
  },
];

export default function Home() {
  return (
    <main
      style={{
        maxWidth: 860,
        margin: "0 auto",
        padding: "2.5rem 1.25rem",
        lineHeight: 1.6,
      }}
    >
      <header
        style={{
          borderBottom: "1px solid #e5e7eb",
          paddingBottom: "1.25rem",
          marginBottom: "2rem",
        }}
      >
        <h1
          style={{
            fontSize: "2rem",
            fontWeight: 800,
            letterSpacing: "-0.02em",
          }}
        >
          Otaku Sync — Documentation
        </h1>
        <p style={{ color: "#6b7280", marginTop: ".35rem" }}>
          Cross-platform anime &amp; manga progress synchronization. Monorepo:
          Next.js 16 · Prisma 7 · Turborepo 2 · pnpm.
        </p>
      </header>

      {/* ── Quickstart ─────────────────────────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          Quickstart
        </h2>
        <ol style={{ paddingLeft: "1.25rem" }}>
          <li>
            <code>pnpm install</code> — install workspace dependencies.
          </li>
          <li>
            <code>cp apps/web/.env.example apps/web/.env.local</code> — then
            fill in real values.
          </li>
          <li>
            <code>pnpm preflight</code> — verifies env vars, the generated
            Prisma client, and your Node version.
          </li>
          <li>
            <code>pnpm dev</code> — web on <code>:3000</code>, docs on{" "}
            <code>:3001</code>.
          </li>
        </ol>
      </section>

      {/* ── Commands ───────────────────────────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          Commands
        </h2>
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: ".92rem",
          }}
        >
          <thead>
            <tr
              style={{ textAlign: "left", borderBottom: "2px solid #e5e7eb" }}
            >
              <th style={{ padding: ".4rem 0", width: "45%" }}>Command</th>
              <th style={{ padding: ".4rem 0" }}>What it does</th>
            </tr>
          </thead>
          <tbody>
            {COMMANDS.map((row) => (
              <tr key={row.cmd} style={{ borderBottom: "1px solid #f3f4f6" }}>
                <td style={{ padding: ".45rem 0" }}>
                  <code>{row.cmd}</code>
                </td>
                <td style={{ padding: ".45rem 0", color: "#374151" }}>
                  {row.what}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* ── Monorepo map ───────────────────────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          Monorepo map
        </h2>
        <ul style={{ paddingLeft: "1.25rem" }}>
          <li>
            <code>apps/web</code> — the product: dashboard, OAuth flows, sync
            API routes.
          </li>
          <li>
            <code>apps/docs</code> — this documentation site.
          </li>
          <li>
            <code>apps/extension</code> — Plasmo-based browser extension
            (DOM/cookie bridges for sites without APIs).
          </li>
          <li>
            <code>packages/sync-core</code> — shared domain core: platform
            types, timestamp-driven per-field conflict resolution, zod schemas,
            adapter registry (23 node:test specs).
          </li>
          <li>
            <code>packages/db</code> — Prisma 7 schema + generated client
            (provider <code>prisma-client</code>, output{" "}
            <code>src/generated/prisma</code>).
          </li>
          <li>
            <code>packages/ui</code>, <code>packages/eslint-config</code>,{" "}
            <code>packages/typescript-config</code> — shared tooling.
          </li>
        </ul>
      </section>

      {/* ── Environment ────────────────────────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          Environment variables
        </h2>
        <p style={{ color: "#6b7280", marginBottom: ".75rem" }}>
          Full template: <code>apps/web/.env.example</code>. Never commit real
          values.
        </p>
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: ".92rem",
          }}
        >
          <thead>
            <tr
              style={{ textAlign: "left", borderBottom: "2px solid #e5e7eb" }}
            >
              <th style={{ padding: ".4rem 0", width: "45%" }}>Key</th>
              <th style={{ padding: ".4rem 0" }}>Purpose</th>
            </tr>
          </thead>
          <tbody>
            {ENV_VARS.map((row) => (
              <tr key={row.key} style={{ borderBottom: "1px solid #f3f4f6" }}>
                <td style={{ padding: ".45rem 0" }}>
                  <code>{row.key}</code>
                </td>
                <td style={{ padding: ".45rem 0", color: "#374151" }}>
                  {row.purpose}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* ── Get your API keys ──────────────────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          Get your API keys
        </h2>
        <p style={{ color: "#6b7280", marginBottom: ".75rem" }}>
          Register on these five sites, paste the values into{" "}
          <code>apps/web/.env.local</code> (local, preferred) or a{" "}
          <code>.env.local</code> at the repo root — both are read (apps/web
          wins per key) — and Vercel → Project → Settings → Environment
          Variables (production). Secrets live only in those places — never in
          Git.
        </p>
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: ".9rem",
          }}
        >
          <thead>
            <tr
              style={{ textAlign: "left", borderBottom: "2px solid #e5e7eb" }}
            >
              <th style={{ padding: ".4rem 0", width: "18%" }}>Service</th>
              <th style={{ padding: ".4rem 0", width: "30%" }}>
                Where to register
              </th>
              <th style={{ padding: ".4rem 0" }}>What to do → keys</th>
            </tr>
          </thead>
          <tbody>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>Google</strong> (sign-in)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                console.cloud.google.com → APIs &amp; Services → Credentials
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                Create <strong>OAuth client ID (Web application)</strong>;
                redirect URI <code>{"{origin}/api/auth/callback/google"}</code>{" "}
                → <code>AUTH_GOOGLE_ID</code> + <code>AUTH_GOOGLE_SECRET</code>
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>Postgres</strong> (your data)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                console.neon.tech → Connection Details → pooled URI
                (recommended) — or Supabase: project → Connect → Connection
                string
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                Copy the <strong>Connection URI</strong> →{" "}
                <code>DATABASE_URL</code>; then run <code>pnpm db:push</code>{" "}
                once
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>AniList</strong> (sign-in + tracker)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                anilist.co/settings/developer → “Create New Application” (old
                /api/v2/apps URL 404s; one redirect URL per app — add a second
                app when deploying)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                Create an application; redirect{" "}
                <code>{"{origin}/api/connect/anilist/callback"}</code> →{" "}
                <code>ANILIST_CLIENT_ID</code> +{" "}
                <code>ANILIST_CLIENT_SECRET</code>
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>MyAnimeList</strong> (sign-in + tracker)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                myanimelist.net/apiconfig
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                New OAuth client; redirect{" "}
                <code>{"{origin}/api/connect/myanimelist/callback"}</code> →{" "}
                <code>MAL_CLIENT_ID</code> + <code>MAL_CLIENT_SECRET</code> +{" "}
                <code>MAL_REDIRECT_URI</code> (same URL)
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>Simkl</strong> (sign-in + tracker)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                simkl.com/settings/developer → “Create new app” (free, no
                approval; client type{" "}
                <strong>Server apps &amp; services</strong> — permanent choice)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                OAuth V2 app; redirect must match byte-for-byte{" "}
                <code>{"{origin}/api/connect/simkl/callback"}</code> →{" "}
                <code>SIMKL_CLIENT_ID</code> + <code>SIMKL_CLIENT_SECRET</code>{" "}
                + <code>SIMKL_REDIRECT_URI</code> (same URL; PKCE S256 — V1
                client ids cannot be upgraded)
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>Shikimori</strong> (sign-in + tracker)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                shikimori.io/oauth/applications → new application (free;
                confidential client; <code>shikimori.io</code> is the canonical
                host)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                Redirect must match byte-for-byte{" "}
                <code>{"{origin}/api/connect/shikimori/callback"}</code> →{" "}
                <code>SHIKIMORI_CLIENT_ID</code> +{" "}
                <code>SHIKIMORI_CLIENT_SECRET</code> +{" "}
                <code>SHIKIMORI_REDIRECT_URI</code> (same URL; scope{" "}
                <code>user_rates</code>, ~1-day tokens rotate automatically)
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>MangaBaka</strong> (sign-in + tracker)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                mangabaka.org/my/apps/new → new application (free; Type{" "}
                <strong>Web</strong> so it keeps the secret, shown once)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                Redirect URL must match byte-for-byte{" "}
                <code>{"{origin}/api/connect/mangabaka/callback"}</code> →{" "}
                <code>MANGABAKA_CLIENT_ID</code> +{" "}
                <code>MANGABAKA_CLIENT_SECRET</code> +{" "}
                <code>MANGABAKA_REDIRECT_URI</code> (same URL; PKCE S256, 7-day
                access + rotating refresh — retired-token reuse would revoke the
                grant, so the app never resends one)
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>AnimeOshi</strong> (sign-in + tracker)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                No self-serve portal — request a client_id from the AnimeOshi
                team with your redirect URL registered (public client, no
                approval flow documented)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                Redirect URL must match byte-for-byte{" "}
                <code>{"{origin}/api/connect/animeoshi/callback"}</code> →{" "}
                <code>ANIMEOSHI_CLIENT_ID</code> +{" "}
                <code>ANIMEOSHI_REDIRECT_URI</code> (same URL; PKCE S256, no
                secret, no scope parameter — the reference integration sends
                none)
              </td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
              <td style={{ padding: ".5rem 0" }}>
                <strong>MangaUpdates</strong> (sign-in + tracker)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                <strong>Nothing to register</strong> — the MU API has no OAuth
                client; you need an ordinary MangaUpdates member account
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                No keys — the form posts username+password to{" "}
                <code>/api/connect/mangaupdates</code>, the server mints the
                session JWT (password discarded). Caveat: the token shares your
                MU website session — signing out there disconnects this app
                (reconnect to fix)
              </td>
            </tr>
            <tr>
              <td style={{ padding: ".5rem 0" }}>
                <strong>Vercel</strong> (hosting)
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                vercel.com → New Project → import this repo
              </td>
              <td style={{ padding: ".5rem 0", color: "#374151" }}>
                Two projects (root <code>apps/web</code>, root{" "}
                <code>apps/docs</code>); paste every key above plus{" "}
                <code>AUTH_SECRET</code>, <code>AUTH_URL</code> and{" "}
                <code>NEXT_PUBLIC_APP_URL</code> ={" "}
                <code>https://osw.hizakilabs.com</code>
              </td>
            </tr>
          </tbody>
        </table>
        <p style={{ color: "#6b7280", marginTop: ".75rem", fontSize: ".9rem" }}>
          <code>{"{origin}"}</code> = <code>http://localhost:3000</code>{" "}
          locally, <code>https://osw.hizakilabs.com</code> in production.
          Generate <code>AUTH_SECRET</code> once with{" "}
          <code>openssl rand -base64 32</code>. After pasting:{" "}
          <code>pnpm preflight</code> validates, and Settings → Setup status
          (signed in) shows which keys are live. AniList and MyAnimeList keys
          double as sign-in methods — the landing page shows &quot;Continue with
          AniList / MyAnimeList&quot; whenever they are set, so Google keys are
          optional. <strong>No API key exists for Jikan</strong> (jikan.moe) or
          AniList&apos;s GraphQL API — both are open and keyless, so there is
          nothing to register for them.
        </p>
      </section>

      {/* ── API surface ────────────────────────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          API surface
        </h2>
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: ".92rem",
          }}
        >
          <thead>
            <tr
              style={{ textAlign: "left", borderBottom: "2px solid #e5e7eb" }}
            >
              <th style={{ padding: ".4rem 0", width: "45%" }}>Route</th>
              <th style={{ padding: ".4rem 0" }}>Purpose</th>
            </tr>
          </thead>
          <tbody>
            {ROUTES.map((row) => (
              <tr key={row.route} style={{ borderBottom: "1px solid #f3f4f6" }}>
                <td style={{ padding: ".45rem 0" }}>
                  <code>{row.route}</code>
                </td>
                <td style={{ padding: ".45rem 0", color: "#374151" }}>
                  {row.purpose}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* ── Troubleshooting ────────────────────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          Troubleshooting
        </h2>
        <p style={{ marginBottom: ".5rem" }}>
          <strong>
            <code>pnpm: 1: This: not found</code> (exit 127) inside turbo tasks
          </strong>{" "}
          — your standalone pnpm shim is corrupted. Fix, then re-run:
        </p>
        <pre
          style={{
            background: "#111827",
            color: "#e5e7eb",
            padding: ".75rem 1rem",
            borderRadius: ".5rem",
            overflowX: "auto",
            fontSize: ".85rem",
            marginBottom: "1rem",
          }}
        >
          {`rm -rf ~/.local/share/pnpm/bin/pnpm ~/.local/share/pnpm/store/v11/links/@pnpm
curl -fsSL https://get.pnpm.io/install.sh | sh -
pnpm install && pnpm preflight`}
        </pre>
        <p style={{ marginBottom: ".5rem" }}>
          <strong>
            <code>NEXT_PUBLIC_APP_URL is not a valid absolute URL</code>
          </strong>{" "}
          — the value in <code>apps/web/.env.local</code> must include the
          scheme: <code>http://localhost:3000</code> for local,{" "}
          <code>https://osw.hizakilabs.com</code> for production. Preflight
          prints the offending value it found — check with{" "}
          <code>grep NEXT_PUBLIC_APP_URL apps/web/.env.local</code>.
        </p>
        <p style={{ marginBottom: ".5rem" }}>
          <strong>
            <code>Prisma client not generated</code>
          </strong>{" "}
          — run <code>pnpm db:generate</code>, or auto-repair it (plus a missing{" "}
          <code>.env.local</code> template) with{" "}
          <code>pnpm preflight --fix</code>. Values you already set are never
          rewritten.
        </p>
        <p style={{ marginBottom: ".5rem" }}>
          <strong>
            <code>ERR_TOO_MANY_REDIRECTS</code> at /dashboard
          </strong>{" "}
          — always caused by a session cookie that exists but carries no user id
          (database/auth-secret change, or a stale cookie). The app now renders
          a &quot;sign out and sign in again&quot; card instead of bouncing.
          Hard-fix: clear site cookies for the domain, sign in again.
        </p>
        <p>
          <strong>Sign-in fails on a fresh deploy</strong> — the Google OAuth
          callback must be registered in Google Cloud Console for the deployed
          origin (e.g.{" "}
          <code>https://osw.hizakilabs.com/api/auth/callback/google</code>), and{" "}
          <code>AUTH_URL</code> / <code>NEXT_PUBLIC_APP_URL</code> must match
          that origin exactly.
        </p>
      </section>

      {/* ── Deploying (Vercel free tier) ───────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          Deploying to Vercel (zero-cost)
        </h2>
        <ol style={{ paddingLeft: "1.25rem" }}>
          <li>
            Import the repo — one project per app: <code>apps/web</code> (web)
            and <code>apps/docs</code> (docs). Root directory per project; build
            command <code>pnpm build</code>.
          </li>
          <li>
            Set env vars on the web project: <code>AUTH_SECRET</code>,{" "}
            <code>DATABASE_URL</code>, <code>AUTH_URL</code> +
            <code>NEXT_PUBLIC_APP_URL</code> (the public origin),{" "}
            <code>AUTH_GOOGLE_ID</code> / <code>AUTH_GOOGLE_SECRET</code>.
          </li>
          <li>
            Provision the schema once against the production database:{" "}
            <code>pnpm --filter @otaku-sync/db push</code> (creates the
            User/Session/Account tables the Google sign-in needs).
          </li>
          <li>
            Register the Google OAuth redirect URI:{" "}
            <code>{"{origin}/api/auth/callback/google"}</code>.
          </li>
          <li>
            Deploy — <code>db:generate</code> runs automatically inside the
            build; fonts are self-hosted so no external network is needed.
          </li>
        </ol>
      </section>

      {/* ── House rules ────────────────────────────────────────── */}
      <section style={{ marginBottom: "2.5rem" }}>
        <h2
          style={{
            fontSize: "1.35rem",
            fontWeight: 700,
            marginBottom: ".6rem",
          }}
        >
          House rules
        </h2>
        <ul style={{ paddingLeft: "1.25rem" }}>
          <li>
            <strong>Prisma 7 only.</strong> Pins stay on 7.x — npm{" "}
            <code>latest</code> may point at an 8.x RC. Docs:{" "}
            <code>prisma.io/orm/v7</code>.
          </li>
          <li>
            <strong>OAuth redirects use plain &lt;a&gt;</strong> (or{" "}
            <code>window.location</code>) — never <code>next/link</code>, which
            fetches an RSC payload the provider can&apos;t serve.
          </li>
          <li>
            <strong>Shared behaviour lives in packages</strong> (sync-core), not
            duplicated per app — mirrors the voix-erp &quot;shared modules so
            behaviour cannot drift&quot; rule.
          </li>
          <li>
            <strong>Design system:</strong> primary{" "}
            <code>#6366f1 / #4f46e5</code> (indigo), accent <code>#10b981</code>{" "}
            (emerald), Space Grotesk headings, Inter body, dark-first UI.
          </li>
          <li>
            <strong>Errors:</strong> log internals server-side, return generic
            messages to clients — never leak <code>error.message</code>.
          </li>
        </ul>
      </section>

      <footer
        style={{
          borderTop: "1px solid #e5e7eb",
          paddingTop: "1rem",
          color: "#9ca3af",
          fontSize: ".85rem",
        }}
      >
        Otaku Sync · zero-cost hosting on Vercel free tier · docs generated for
        the 2026-12 codebase state.
      </footer>
    </main>
  );
}
