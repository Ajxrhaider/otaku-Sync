# Changelog

All notable changes to Otaku Sync are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/); versioning follows the
repo's `A0.0.x` tag convention. Process rule (adopted from voix-erp): the
changelog entry ships **in the same PR** as the change, and PR numbers must
be real — never invented.

## [Unreleased]

## [0.0.12] — 2026-12-21

### Added

- **Public `/status` page**: live Operational/Degraded badge (real DB
  probe), version, uptime, database latency, and the provider-config
  matrix — linked from the landing footer, dashboard header, and
  Settings → App. `GET /api/health` now also reports `providers`
  (booleans) for external monitors.
- **Sync Audit Trail tools**: per-platform filter chips (All / AniList /
  MyAnimeList) and an **Export CSV** button that downloads the visible
  rows client-side (RFC-4180 quoting, dated filename).
- **Skip-to-content link** on every page (`#main` target) plus Open
  Graph / Twitter card metadata for shared-link previews.
- **CI smoke job**: `.github/workflows/ci.yml` boots the dev server and
  runs the 13-check HTTP smoke suite on every PR/push to main.
- `pnpm dev:ext` (extension only) and `pnpm dev:all` (everything) —
  root `pnpm dev` now runs just web + docs.

### Fixed

- **`prisma db push` guidance**: new `scripts/require-db-url.mjs` guard
  runs before the CLI and prints where to obtain/paste `DATABASE_URL`
  (Neon / Supabase paths included) instead of Prisma's cryptic
  "datasource.url property is required" error.
- **`web#check-types` race (TS6053)**: check-types now runs
  `next typegen` before `tsc --noEmit`, regenerating the `.next/dev/types`
  files a concurrent `next build`/`dev` may have wiped.
- **Dev server resilience**: a crash in the Plasmo extension watcher
  ("corrupted size vs. prev_size" / registry timeouts) no longer takes
  web + docs down with it — `pnpm dev` is filtered to those two.
- **MissingSecret on fresh clones**: local dev falls back to a fixed
  session secret (production still requires `AUTH_SECRET`); the Google
  provider is only registered when its keys exist, and the landing
  button renders disabled with a setup hint instead of 500ing.
- **AniList registration URL**: docs/README/`.env.example` now point at
  `https://anilist.co/settings/developer` (the old `/api/v2/apps` path
  404s) and note AniList's one-redirect-URL-per-application rule.
- **Supabase connection-string path**: setup docs follow the current
  dashboard (Project → Connect → Connection string), with Neon as the
  recommended option.

## [0.0.11] — 2026-12-21

### Added

- **"Get your API keys" registration guide** (README + docs app): every
  service to register on (Google Cloud Console, Supabase/Neon, AniList,
  MyAnimeList, Vercel), the exact redirect URIs to paste, the env keys
  each yields, and where to put them (`.env.local` + Vercel env vars).
- **Settings → Setup status**: live per-provider configuration checklist
  (booleans only — never secret values) linking the guide.
- **Test connection** button per linked tracker (Settings) → new
  `POST /api/credentials/test`: auth-guarded, 10/min/user, 8s provider
  timeouts, verifies the stored token via AniList `Viewer` / MAL
  `users/me` and reports the authenticated username inline.
- Landing page shows an amber first-run notice when Google sign-in keys
  are missing (points at the guide instead of a silently failing button).
- `AUTH_URL` guidance: optional preflight warning + `.env.example` entry
  (required on Vercel; local dev auto-detects).

### Fixed

- Dashboard "Sync events" stat now shows the **true total** via a new
  soft-fail count query — previously it reported the activity feed's
  10-row cap for accounts with more history.

### Changed

- `APP_VERSION` → A0.0.11; smoke suite → **13 checks** (adds the
  connection-test signed-out guard).

PR: #7

## [0.0.10] — 2026-12-21

### Added

- Voix-ERP-style methodology adoption: narrow CI gates (`.github/workflows/ci.yml`),
  PR template, this changelog, dated `docs/feature-audit.md`, HTTP smoke
  script (`pnpm smoke`), in-memory rate limiting on sync/connect routes,
  `x-request-id` middleware, and preflight guards for broken pnpm shims and
  undocumented README commands.
- **Settings page** (`/settings`): account profile, linked trackers with
  working Disconnect buttons (`DELETE /api/credentials`, per-user 10/min,
  idempotent), app info section, danger-zone sign-out — responsive from
  390px up.
- **Security headers** on every response (nosniff, frame-deny, referrer
  policy, Permissions-Policy, HSTS) via middleware; `x-request-id` remains
  API-only.
- Dashboard route skeleton (`loading.tsx`) — no layout shift while data
  resolves; landing footer with status/GitHub/tracker links.
- `pnpm format:check` CI gate; `apps/web` unit tests (node:test via tsx)
  for the rate limiter + client-IP helper; smoke suite extended to 11
  checks (`/settings` 307, `DELETE /api/credentials` 401).
- **Dashboard summary stats** — trackers connected / sync events / last
  sync cards (mobile-first grid, zero extra queries).
- **`pnpm verify`** — one-command local gate: format:check → preflight
  --ci → check-types → lint → test → build.
- **`pnpm preflight --fix`** — auto-repairs a missing `.env.local`
  (copies the template) and a missing Prisma client (runs
  `pnpm db:generate`); never rewrites values you already set.
- **Settings loading skeleton** (`settings/loading.tsx`) and root error
  boundary (`global-error.tsx`) for layout-level failures.
- `/api/health` now reports the release `version` (single source:
  `lib/version.ts`, also read by the settings page).
- Smoke suite → 12 checks (adds CORS `OPTIONS /api/sync` preflight and
  health payload `version` assertion).

### Fixed

- **Production `ERR_TOO_MANY_REDIRECTS` at /dashboard** (osw.hizakilabs.com):
  landing ⇄ dashboard mutual redirects looped when a session existed
  without `user.id` (or auth flapped between requests). Now: landing only
  bounces on a _complete_ session and never when `?from=dashboard`;
  dashboard redirects to `/?from=dashboard` only when signed out and
  renders an inline "sign out and sign in again" card when the id is
  missing; the proxy's cookie presence-check matches any cookie containing
  `session` (all NextAuth name variants). Bounded to zero cycles.
- `session.user.id` now guaranteed by `auth.ts` (adapter `user.id` with
  `token.sub` fallback) + a `next-auth.d.ts` type augmentation.
- Preflight's invalid-`NEXT_PUBLIC_APP_URL` error now prints the offending
  value plus the expected format (the user-reported setup failure).
- `POST /api/sync` origin guard accepts same-origin requests by comparing
  against the URL the request arrived on — no longer 403s when
  `NEXT_PUBLIC_APP_URL` is unset or behind a reverse proxy.
- Queue playground "Clear queue" reports failures inline instead of
  claiming success blindly (disabled while in flight, like its siblings).

### Security

- `X-Powered-By` header disabled (`poweredByHeader: false`).
- `Cache-Control: no-store` on every `/api/*` response — authenticated
  JSON can no longer be stored by shared proxies/CDNs.

### Changed

- Dependency refresh: extension → React 19.3.1 + @types/react 19 +
  @types/chrome 0.3.10 (Plasmo build verified green); `@types/node` →
  26.x (docs, ui); `eslint-plugin-react-hooks` → 7.x (matches
  eslint-config-next 16.5.3's own dependency); `globals` → 17.x. Kept
  deliberately: TypeScript 5.9.2 (eslint-config-next peer `<6.1.0`),
  Prisma 7.x (npm latest is an 8.x RC), ESLint 9, Next 16.5.3.

PR: #6

## [A0.0.7.1] — 2026-12-20

### Fixed

- `apps/web/.env.example` was swallowed by `.env*` gitignore rules; now
  un-ignored and committed (README + `pnpm preflight` tell users to copy it).

PR: #3

## [A0.0.7] — 2026-12-20

### Security

- SQL injection in `POST /api/sync` (allowlisted platform→column map);
  Origin guard on state-changing routes; no more `error.message` leakage;
  parameterized seeder inserts.

### Added

- Unified tracker-credential store (ends raw-SQL vs Prisma split-brain),
  `GET /api/health`, `/api/sync/queue` offline-queue API + dashboard
  playground, MyAnimeList connect button, sign-out, OAuth banner, 404/500
  error boundaries, self-hosted Space Grotesk + Inter (fontsource),
  `pnpm preflight`, `.env.example`, real README/docs content.

### Changed

- next 16.5.3, react 19.3.1, prisma 7.10.1, turbo 2.11.17, tailwind 4.3.5,
  prettier 3.10.3 (Prisma stays on 7.x by policy).

PRs: #2 (with A0.0.6)

## [A0.0.6] — 2026-12-20

### Added

- `@otaku-sync/sync-core`: platform types (10 trackers), timestamp-driven
  per-field conflict resolution, zod boundary schemas, `PlatformAdapter`
  contract + registry, 23 node:test specs, turbo `test` task.

PR: #2

## [A0.0.5] — 2026-12-18

### Fixed

- `Cannot find module '.prisma/client/default'` under Prisma 7: migrated to
  the `prisma-client` generator with local output, wired `db:generate` into
  turbo (build/check-types/dev + globalEnv), fixed 4 pre-existing type
  errors, RSC OAuth redirect rule documented.

PR: #1
