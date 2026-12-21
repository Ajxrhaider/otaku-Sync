# Feature audit — 2026-12-21

Dated per-area status table (pattern adopted from voix-erp's
`docs/feature-audit.md`): every area names its state and the evidence
behind it. Update this file in the same PR that changes an area's status.

| Area                                                | Status             | Evidence / tests                                                     |
| --------------------------------------------------- | ------------------ | -------------------------------------------------------------------- |
| Google sign-in (NextAuth v5 + pg adapter)           | ✅ wired           | `pnpm build` passes; `/api/auth/session` smoke 200                   |
| AniList connect + callback                          | ✅ wired           | unified credential upsert; origin-guarded; error hygiene             |
| MyAnimeList connect + callback (state + PKCE plain) | ✅ wired           | state/verifier cookies validated; boolean-only logs                  |
| Kitsu connect page/routes                           | ⚠️ user-local only | exists in your local unpushed files — not in this repo yet           |
| Tracker credential storage                          | ✅ unified         | `lib/trackers.ts` reads raw+Prisma, writes both best-effort          |
| Cross-platform id mapping                           | ✅ read paths      | raw `anime_mappings` first, Prisma fallback (`mapping-resolver`)     |
| Episode push to AniList (`POST /api/sync`)          | ✅ secured         | allowlisted columns, origin check, rate-limited, request-id logged   |
| Offline queue API + playground                      | ✅ demo-grade      | sync-core validation + resolver; in-memory (Postgres planned)        |
| Conflict resolution core                            | ✅ tested          | `packages/sync-core` — 23/23 node:test specs                         |
| Sync audit feed                                     | ✅ wired           | server-side initial data; `/api/sync/history` logs failures          |
| Health endpoint                                     | ✅ live            | `/api/health` liveness + DB probe, `ok\|degraded`                    |
| Error/404 boundaries                                | ✅ live            | `app/error.tsx`, `app/not-found.tsx`                                 |
| Rate limiting (sync/connect)                        | ✅ in-memory       | per-instance fixed window; Postgres/Upstash planned                  |
| Request id correlation                              | ✅ live            | `x-request-id` middleware on `/api/*`                                |
| CI gates                                            | ✅ live            | preflight/format/types/lint/test/build — format:check added today    |
| Changelog-per-PR process                            | ✅ adopted         | `CHANGELOG.md` + PR template checklist                               |
| Settings page + tracker disconnect                  | ✅ live            | `/settings`; `DELETE /api/credentials` 10/min/user, idempotent       |
| Security headers (middleware)                       | ✅ live            | nosniff, frame-deny, referrer, permissions, HSTS on all responses    |
| Rate-limiter unit tests (web)                       | ✅ tested          | `pnpm --filter web test` — node:test via tsx                         |
| Dashboard loading skeleton                          | ✅ live            | route-level `loading.tsx`, pulse placeholders                        |
| Landing footer                                      | ✅ live            | status/GitHub/tracker links, responsive                              |
| Auth session id contract                            | ✅ hardened        | auth.ts user.id/token.sub + next-auth.d.ts augmentation              |
| Redirect-loop protection                            | ✅ live            | one-way rules + ?from=dashboard guard; fixed prod TOO_MANY_REDIRECTS |
| Docs troubleshooting + Vercel deploy sections       | ✅ live            | pnpm shim fix, loop explanation, env + OAuth checklist               |
| Docs site                                           | ✅ real content    | quickstart, commands, env, API table, house rules                    |
| Preflight (`pnpm preflight`)                        | ✅ live            | env + client + node + shim + README guards; `--fix` auto-repairs     |
| One-command verify gate (`pnpm verify`)             | ✅ live            | format + preflight --ci + types + lint + test + build                |
| Smoke tests                                         | ✅ HTTP-level      | 13 checks: pages, guards, CORS, health version, conn-test guard      |
| "Get your API keys" registration guide              | ✅ live            | README + docs: 5 services, redirect URIs, key names, paste targets   |
| Settings → Setup status checklist                   | ✅ live            | per-provider presence booleans, links guide, no secrets shown        |
| Test connection button + route                      | ✅ live            | `POST /api/credentials/test` 10/min/user, 8s timeouts, AniList/MAL   |
| Landing first-run config notice                     | ✅ live            | amber banner when AUTH_GOOGLE_ID missing                             |
| AUTH_URL deploy guidance                            | ✅ live            | preflight optional warning + .env.example entry (required Vercel)    |
| True sync-event count on dashboard                  | ✅ fixed           | soft-fail count query — feed's 10-row cap no longer under-reports    |
| Dashboard summary stats                             | ✅ live            | connected/sync-events/last-sync cards, mobile-first grid             |
| Settings route skeleton                             | ✅ live            | `settings/loading.tsx` pulse placeholders                            |
| Root error boundary (`global-error.tsx`)            | ✅ live            | catches layout-level failures (inline-styled fallback)               |
| API cache hardening                                 | ✅ live            | `Cache-Control: no-store` on every `/api/*` response                 |
| App version single source (`lib/version.ts`)        | ✅ live            | settings + `/api/health` both read `APP_VERSION`                     |
| Same-origin fallback in sync origin guard           | ✅ fixed           | works without NEXT_PUBLIC_APP_URL / behind proxies                   |
| Browser e2e (Playwright)                            | ⏳ planned         | voix-style, local/release-only — after adapters land                 |
| Platform adapters (10)                              | ❌ 0/10 registered | next major: AniList/MAL/Kitsu first (auth exists)                    |
| Mutation dispatcher                                 | ❌ not started     | consumes sync-core `registry` + `resolveConflicts`                   |
| Rate-limit docs per platform                        | ⏳ placeholder     | `capabilities.rateLimitPerHour` awaiting per-platform audit          |
| Browser extension                                   | ⚠️ scaffold        | Plasmo config present; no content scripts yet                        |
| Expo mobile shell                                   | ❌ planned         | schema-first core ready (SDK 58 line)                                |
| Tauri desktop shell                                 | ❌ planned         | schema-first core ready (v2 line)                                    |
| PWA (Serwist)                                       | ❌ planned         | `--webpack`/Turbopack note documented in docs app                    |
| Vercel deploy                                       | ⏳ user-side       | env vars enumerated in `.env.example`; `pnpm preflight` validates    |
| Prisma schema push                                  | ⏳ user-side       | `pnpm db push --filter @otaku-sync/db` on schema change only         |
