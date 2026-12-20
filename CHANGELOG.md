# Changelog

All notable changes to Otaku Sync are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/); versioning follows the
repo's `A0.0.x` tag convention. Process rule (adopted from voix-erp): the
changelog entry ships **in the same PR** as the change, and PR numbers must
be real — never invented.

## [Unreleased]

### Added
- Voix-ERP-style methodology adoption: narrow CI gates (`.github/workflows/ci.yml`),
  PR template, this changelog, dated `docs/feature-audit.md`, HTTP smoke
  script (`pnpm smoke`), in-memory rate limiting on sync/connect routes,
  `x-request-id` middleware, and preflight guards for broken pnpm shims and
  undocumented README commands.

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
