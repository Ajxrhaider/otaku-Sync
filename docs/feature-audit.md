# Feature audit — 2026-12-21

Dated per-area status table (pattern adopted from voix-erp's
`docs/feature-audit.md`): every area names its state and the evidence
behind it. Update this file in the same PR that changes an area's status.

| Area                                                          | Status             | Evidence / tests                                                                                                  |
| ------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Google sign-in (NextAuth v5 + pg adapter)                     | ✅ wired           | `pnpm build` passes; `/api/auth/session` smoke 200                                                                |
| AniList connect + callback                                    | ✅ wired           | unified credential upsert; origin-guarded; error hygiene                                                          |
| MyAnimeList connect + callback (state + PKCE plain)           | ✅ wired           | state/verifier cookies validated; boolean-only logs                                                               |
| Kitsu connect page/routes                                     | ⚠️ user-local only | exists in your local unpushed files — not in this repo yet                                                        |
| Tracker credential storage                                    | ✅ unified         | `lib/trackers.ts` reads raw+Prisma, writes both best-effort                                                       |
| Cross-platform id mapping                                     | ✅ read paths      | raw `anime_mappings` first, Prisma fallback (`mapping-resolver`)                                                  |
| Episode push to AniList (`POST /api/sync`)                    | ✅ secured         | allowlisted columns, origin check, rate-limited, request-id logged                                                |
| Offline queue API + playground                                | ✅ demo-grade      | sync-core validation + resolver; in-memory (Postgres planned)                                                     |
| Conflict resolution core                                      | ✅ tested          | `packages/sync-core` — 23/23 node:test specs                                                                      |
| Sync audit feed                                               | ✅ wired           | server-side initial data; `/api/sync/history` logs failures                                                       |
| Health endpoint                                               | ✅ live            | `/api/health` liveness + DB probe, `ok\|degraded`                                                                 |
| Error/404 boundaries                                          | ✅ live            | `app/error.tsx`, `app/not-found.tsx`                                                                              |
| Rate limiting (sync/connect)                                  | ✅ in-memory       | per-instance fixed window; Postgres/Upstash planned                                                               |
| Request id correlation                                        | ✅ live            | `x-request-id` middleware on `/api/*`                                                                             |
| CI gates                                                      | ✅ live            | preflight/format/types/lint/test/build — format:check added today                                                 |
| Changelog-per-PR process                                      | ✅ adopted         | `CHANGELOG.md` + PR template checklist                                                                            |
| Settings page + tracker disconnect                            | ✅ live            | `/settings`; `DELETE /api/credentials` 10/min/user, idempotent                                                    |
| Security headers (middleware)                                 | ✅ live            | nosniff, frame-deny, referrer, permissions, HSTS on all responses                                                 |
| Rate-limiter unit tests (web)                                 | ✅ tested          | `pnpm --filter web test` — node:test via tsx                                                                      |
| Dashboard loading skeleton                                    | ✅ live            | route-level `loading.tsx`, pulse placeholders                                                                     |
| Landing footer                                                | ✅ live            | status/GitHub/tracker links, responsive                                                                           |
| Auth session id contract                                      | ✅ hardened        | auth.ts user.id/token.sub + next-auth.d.ts augmentation                                                           |
| Redirect-loop protection                                      | ✅ live            | one-way rules + ?from=dashboard guard; fixed prod TOO_MANY_REDIRECTS                                              |
| Docs troubleshooting + Vercel deploy sections                 | ✅ live            | pnpm shim fix, loop explanation, env + OAuth checklist                                                            |
| Docs site                                                     | ✅ real content    | quickstart, commands, env, API table, house rules                                                                 |
| Preflight (`pnpm preflight`)                                  | ✅ live            | env + client + node + shim + README guards; `--fix` auto-repairs                                                  |
| One-command verify gate (`pnpm verify`)                       | ✅ live            | format + preflight --ci + types + lint + test + build                                                             |
| Smoke tests                                                   | ✅ HTTP-level      | 13 checks: pages, guards, CORS, health version, conn-test guard                                                   |
| "Get your API keys" registration guide                        | ✅ live            | README + docs: 5 services, redirect URIs, key names, paste targets                                                |
| Settings → Setup status checklist                             | ✅ live            | per-provider presence booleans, links guide, no secrets shown                                                     |
| Test connection button + route                                | ✅ live            | `POST /api/credentials/test` 10/min/user, 8s timeouts, AniList/MAL                                                |
| Landing first-run config notice                               | ✅ live            | amber banner when AUTH_GOOGLE_ID missing                                                                          |
| AUTH_URL deploy guidance                                      | ✅ live            | preflight optional warning + .env.example entry (required Vercel)                                                 |
| True sync-event count on dashboard                            | ✅ fixed           | soft-fail count query — feed's 10-row cap no longer under-reports                                                 |
| Dashboard summary stats                                       | ✅ live            | connected/sync-events/last-sync cards, mobile-first grid                                                          |
| Settings route skeleton                                       | ✅ live            | `settings/loading.tsx` pulse placeholders                                                                         |
| Root error boundary (`global-error.tsx`)                      | ✅ live            | catches layout-level failures (inline-styled fallback)                                                            |
| API cache hardening                                           | ✅ live            | `Cache-Control: no-store` on every `/api/*` response                                                              |
| App version single source (`lib/version.ts`)                  | ✅ live            | settings + `/api/health` both read `APP_VERSION`                                                                  |
| Same-origin fallback in sync origin guard                     | ✅ fixed           | works without NEXT_PUBLIC_APP_URL / behind proxies                                                                |
| Browser e2e (Playwright)                                      | ⏳ planned         | voix-style, local/release-only — after adapters land                                                              |
| Platform adapters (10)                                        | ❌ 0/10 registered | next major: AniList/MAL/Kitsu first (auth exists)                                                                 |
| Mutation dispatcher                                           | ❌ not started     | consumes sync-core `registry` + `resolveConflicts`                                                                |
| Rate-limit docs per platform                                  | ⏳ placeholder     | `capabilities.rateLimitPerHour` awaiting per-platform audit                                                       |
| Browser extension                                             | ⚠️ scaffold        | Plasmo config present; no content scripts yet                                                                     |
| Expo mobile shell                                             | ❌ planned         | schema-first core ready (SDK 58 line)                                                                             |
| Tauri desktop shell                                           | ❌ planned         | schema-first core ready (v2 line)                                                                                 |
| PWA (Serwist)                                                 | ❌ planned         | `--webpack`/Turbopack note documented in docs app                                                                 |
| Vercel deploy                                                 | ⏳ user-side       | env vars enumerated in `.env.example`; `pnpm preflight` validates                                                 |
| Prisma schema push                                            | ⏳ user-side       | `pnpm db push --filter @otaku-sync/db` on schema change only                                                      |
| Public `/status` page                                         | ✅ live            | real DB probe badge, uptime, version, setup matrix; linked ×3                                                     |
| `/api/health` providers block                                 | ✅ live            | google/anilist/mal booleans for monitors (values never exposed)                                                   |
| Sync feed platform filter chips                               | ✅ live            | All/AniList/MAL client-side; distinct empty states per view                                                       |
| Sync feed CSV export                                          | ✅ live            | Blob download of visible rows, RFC-4180 quoting, dated filename                                                   |
| Skip-to-content + focus targets                               | ✅ live            | layout `#main` link; dashboard/settings/status roots focusable                                                    |
| Open Graph / Twitter metadata                                 | ✅ live            | layout.tsx cards for shared-link previews                                                                         |
| CI HTTP smoke job                                             | ✅ live            | ci.yml boots dev (web+docs) and runs 13 checks on PR/push                                                         |
| Dev task split (dev / dev:ext / dev:all)                      | ✅ fixed           | Plasmo watcher crash can no longer kill web+docs                                                                  |
| `require-db-url.mjs` push guard                               | ✅ live            | actionable DATABASE_URL error instead of Prisma's datasource.url text                                             |
| check-types via `next typegen`                                | ✅ fixed           | TS6053 (.next/dev/types wiped by concurrent build) resolved                                                       |
| Dev-only AUTH_SECRET fallback                                 | ✅ live            | fresh clone runs locally; production still enforces real secret                                                   |
| Conditional Google provider + disabled landing button         | ✅ live            | no more 500s from /api/auth/signin/google on unconfigured deploys                                                 |
| AniList registration URL corrected                            | ✅ fixed           | anilist.co/settings/developer + one-redirect-URL-per-app noted                                                    |
| Supabase connection-string path updated                       | ✅ fixed           | current dashboard: project → Connect → Connection string                                                          |
| Sign in with AniList / MyAnimeList (no Google needed)         | ✅ live            | landing buttons → connect flows double as sign-in; session minted via lib/oauth-signin.ts; tracker auto-connected |
| Empty `AUTH_SECRET=` dev fallback fixed                       | ✅ live            | truthiness (`trim() \|\|`) instead of `??` — empty string no longer triggers MissingSecret                        |
| AniList OAuth `state` CSRF protection                         | ✅ live            | one-time state cookie validated+cleared before token exchange (booleans-only logs)                                |
| MAL callback unified credential upsert                        | ✅ live            | raw + Prisma backends, was Prisma-only (raw-only deployments lost the row)                                        |
| DB defaults for raw Auth.js writes                            | ✅ live            | User/Account/Session/TrackerCredential ids: `dbgenerated("gen_random_uuid()")` — pg-adapter INSERTs omit id       |
| `pnpm db:push` root alias                                     | ✅ live            | one-word schema push; README/docs updated                                                                         |
| Root turbo scripts all `--env-mode=loose`                     | ✅ live            | build/db:generate/lint/test/check-types now pass operator env (was: strict strips it)                             |
| Settings shows real sign-in methods                           | ✅ fixed           | lib/sign-in-methods.ts dual-source read; replaces hardcoded "Signed in via Google"                                |
| Synthetic provider emails hidden                              | ✅ fixed           | `…@users.otaku-sync.local` placeholders render as "No email on file"                                              |
| Landing setup notice links its guide                          | ✅ fixed           | "Get your API keys" is a real link (README anchor) — the setup walkthrough is one click away                      |
| Session-secret visibility                                     | ✅ live            | Setup status row + `/api/health` `authSecret` enum (set / dev-fallback / missing)                                 |
| OAuth callback rate limiting                                  | ✅ live            | AniList/MAL callbacks: 30/min/IP with Retry-After (initiation routes were already limited)                        |
| Dashboard header wraps on narrow phones                       | ✅ fixed           | button group flex-wrap — no horizontal overflow at 320 px                                                         |
| Keyless-API notes (Jikan / AniList GraphQL)                   | ✅ live            | README + docs + .env.example: no key exists to obtain; nothing to register                                        |
| Header comments on every source file                          | ✅ live            | audit found 6 files without headers — all annotated                                                               |
| Repo-root .env.local/.env pickup                              | ✅ fixed           | next.config.ts merges root env at startup; strict precedence app-dir > root; names-only log                       |
| Google keys: both halves + aliases                            | ✅ fixed           | lib/google-keys.ts single source (provider, landing, status, health); GOOGLE_* aliases now read                   |
| Preflight validates merged env                                | ✅ fixed           | doctor.mjs parses every source in precedence order, strips quotes, prints files read                              |
| Root .env.example template                                    | ✅ live            | root-level template for keys-naturally-at-root setups; points to apps/web full template                           |
| Key locations documented (app dir OR repo root)               | ✅ live            | landing notice + README + docs + .env.example state both locations and per-key precedence                         |
| Env-scan diagnostics (files, halves, near-miss names)         | ✅ fixed           | lib/env-scan.ts → landing zero-method panel + status page + health env block; names only                          |
| Root discovery covers every .env* variant                     | ✅ fixed           | next.config.ts tiers (.env → variants → .local); BOM-tolerant parsers both sides                                  |
| Whitespace-only secrets rejected                              | ✅ fixed           | trimmed checks for AniList/MAL buttons and /api/health providers                                                  |
| Preflight: half-config + near-miss + empty-key warnings       | ✅ fixed           | doctor.mjs dynamic discovery, emptyInFiles map, alias rename hints                                                |
| Header comments on every code file                            | ✅ fixed           | last 7 uncommented files (postcss config, ui button/card/code, sync-core tests)                                   |
| Quoted values (straight + curly) parsed consistently          | ✅ fixed           | stripValue() in next.config.ts, env-scan, doctor: KEY="v" set, KEY="" empty, “v” → v                              |
| Credential sweep outside .env* files                          | ✅ fixed           | env-scan + preflight find provider keys in txt/json/backup; file+key names only                                   |
| Empty-key messages name the file                              | ✅ fixed           | emptyKeyFiles map → landing + status panels show "(in apps/web/.env.local)"                                       |
| Startup warning: files exist, no key values                   | ✅ fixed           | next.config.ts logs a names-only warning for the unfilled-template state                                          |
| Schema maps lowercase auth tables (@@map)                     | ✅ fixed           | schema.prisma users/accounts/sessions/verification_token + tracker_credentials/username; adapter raw SQL matches  |
| updatedAt DB default for adapter INSERTs                      | ✅ fixed           | @default(now()) @updatedAt on User/TrackerCredential — pg-adapter omits the column on insert                      |
| Preflight checks auth TABLES, not just DATABASE_URL           | ✅ fixed           | packages/db/scripts/check-auth-tables.mjs spawned by doctor.mjs; legacy PascalCase detection                      |
| /status + /api/health report missing auth tables              | ✅ fixed           | lib/auth-tables.ts (15 s cache, names only) → amber banner on /status, authTables block in health                 |
| /auth/error page maps codes + live table probe                | ✅ fixed           | auth.ts pages.error → app/auth/error/page.tsx replaces NextAuth's bare "Server error" screen                      |
| Kitsu sign-in + connect (password grant)                      | ✅ live            | lib/kitsu.ts + POST /api/connect/kitsu; dual flow (provision/link) like the OAuth callbacks                       |
| Kitsu credential form (landing + dashboard)                   | ✅ live            | components/kitsu-connect-form.tsx — plain form POST, no JS required, explicit password disclosure                 |
| Kitsu allowlisted on credentials DELETE + Test connection     | ✅ fixed           | ALLOWED_PLATFORMS + kitsu self probe in api/credentials{,/test}                                                   |
| Kitsu in setup matrix / env-scan / preflight / health         | ✅ live            | setup-status row (no key needed), KITSU_* recognized + half-pair warnings, providers.kitsu=true                   |
| Kitsu documented (env templates, README, docs)                | ✅ live            | both .env.example blocks, README setup row 5, docs key + route tables                                             |
| Simkl sign-in + connect (AUTH V2, PKCE S256)                  | ✅ live            | lib/simkl.ts + api/connect/simkl{,/callback}; authorize simkl.com → token api.simkl.com; dual flow like MAL       |
| Simkl token read-through + rotation                           | ✅ live            | lib/simkl-refresh.ts — 7d access / 180d sliding refresh, 5-min buffer, mirrors mal-refresh.ts                     |
| Simkl allowlisted on credentials DELETE + Test connection     | ✅ fixed           | ALLOWED_PLATFORMS + users/settings probe in api/credentials{,/test}                                               |
| Simkl in setup matrix / env-scan / preflight / health         | ✅ live            | setup-status SIMKL_* row, env-scan keys, doctor optional + half-pair lists, providers.simkl                       |
| Simkl documented (env templates, README, docs)                | ✅ live            | both .env.example blocks, README setup row 6, docs keys + ROUTES + registration table                             |
| Settings provider labels for Simkl + Kitsu                    | ✅ fixed           | sign-in-methods PROVIDER_ORDER/LABELS (kitsu previously fell back to the raw id)                                  |
| Shikimori sign-in + connect (OAuth2 confidential client)      | ✅ live            | lib/shikimori.ts + api/connect/shikimori{,/callback}; shikimori.io consent → /oauth/token (PKCE S256 + secret)    |
| Shikimori token read-through + rotation                       | ✅ live            | lib/shikimori-refresh.ts — ~1-day access / rotating refresh pair, 5-min buffer, mirrors mal/simkl-refresh.ts      |
| Shikimori allowlisted on credentials DELETE + Test connection | ✅ fixed           | ALLOWED_PLATFORMS + whoami probe (rotates first) in api/credentials{,/test}                                       |
| Shikimori in setup matrix / env-scan / preflight / health     | ✅ live            | setup-status SHIKIMORI_* row, env-scan keys, doctor optional + half-pair + empty lists, providers.shikimori       |
| Shikimori documented (env templates, README, docs)            | ✅ live            | both .env.example blocks, README setup row 7, docs keys + ROUTES + registration table                             |
| Shikimori settings label + landing/dashboard buttons          | ✅ live            | sign-in-methods PROVIDER_ORDER/LABELS, purple landing button + dashboard card (initials SH)                       |
| MangaUpdates sign-in + connect (session JWT, no OAuth)        | ✅ live            | lib/mangaupdates.ts + POST /api/connect/mangaupdates; PUT /account/login → context.session_token; dual flow       |
| MangaUpdates credential form (landing + dashboard)            | ✅ live            | components/mangaupdates-connect-form.tsx — plain form POST, no JS required, single-session disclosure             |
| MangaUpdates allowlisted on credentials DELETE + Test         | ✅ fixed           | ALLOWED_PLATFORMS + /account/profile probe in api/credentials{,/test}                                             |
| MangaUpdates in setup matrix / health / settings labels       | ✅ live            | setup-status always-ready row, providers.mangaupdates=true, PROVIDER_ORDER/LABELS                                 |
| MangaUpdates documented (env notes, README, docs)             | ✅ live            | both .env.example comment blocks, README setup row 8 (Vercel→9), docs key + route + registration rows             |
