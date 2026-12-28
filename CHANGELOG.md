# Changelog

All notable changes to Otaku Sync are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/); versioning follows the
repo's `A0.0.x` tag convention. Process rule (adopted from voix-erp): the
changelog entry ships **in the same PR** as the change, and PR numbers must
be real — never invented.

## [Unreleased]

## [0.0.57] — 2026-12-28

### Added

- **Rating push-out completed — all 7 platforms now carry score edits.**
  MangaUpdates and Simkl previously dropped `set.score` silently; both now
  push ratings, closing the last two gaps in the 0–10 canonical scale.
  - **MangaUpdates:** the OpenAPI-documented `PUT/DELETE /v1/series/{id}/rating`
    (int 1–10, Bearer session). A score that rounds to ≥1 sets; 0 (or anything
    rounding to 0) clears via DELETE — never by deleting the list record.
    Rating-only mutations skip list endpoints entirely (one request, no
    phantom list entries); `getProgress` reads the rating back so conflict
    resolution sees remote scores.
  - **Simkl:** `POST /sync/ratings` (`anime[]`, int 1–10) and
    `POST /sync/ratings/remove` for score 0. Simkl accepts out-of-range
    ratings **silently** (201 + `not_found[]`), so values are clamped
    client-side and every response body is inspected — a dropped rating is
    a `rejected` failure, never a false success. The watchlist read is now
    skipped for status-only/rating-only mutations (one request fewer).
- **GitHub Actions bumped to current majors:** `actions/checkout@v5`,
  `actions/setup-node@v5` (clears the Node-20 deprecation annotations
  noted as cosmetic in 0.0.55).
- 6 new unit tests pin the conversion rules and wire shapes
  (`ratings.test.ts`): set-vs-clear threshold, 1–10 clamps, both request
  bodies.

## [0.0.56] — 2026-12-28

### Added

- **ZIP / File Manager deployment path (no SSH).**
  - `deploy/package-zip.mjs` assembles a self-contained upload package
    from a `deploy/build.sh` output: standalone server + pruned
    node_modules + staged static/public + Passenger adapter + minimal
    root package.json + this guide. Refuses to ship credentials, unsafe
    or escaping symlinks.
  - **Portability, verified at the binary level:** the bundle's only
    native binaries are the two sharp variants; `objdump` shows
    GLIBC ≤ 2.17 — they load on every standard cPanel host OS. Prisma 7
    is pure TypeScript (no engine binary). Node itself is the host's
    22.24.0.
  - **Symlink correctness:** Next's standalone output emits some
    node_modules links as absolute paths into the build machine — they
    would dangle on any host. The packager rewrites every link to a
    relative intra-tree path (pnpm resolution depends on them — a
    dereferenced/materialized ZIP provably fails with `Cannot find
module '@swc/helpers'`) and stores symlinks as symlinks. The built
    package was validated end-to-end: ZIP → extract → boot through
    `deploy/passenger.cjs` → landing 200, static asset 200, health JSON,
    auth guards intact.
  - **`DEPLOY-ZIP.md`:** the ordered no-SSH phases (upload/extract
    outside the doc root, Setup Node.js App fields, env via UI or
    File Manager-created `apps/web/.env.production`, Neon test branch +
    schema push from the user's own machine, health-as-egress-verdict,
    failure-signature table, rollback). Host compatibility that cannot
    be proven from here is listed as explicit checks, not claims.

### Added (UI)

- **Library bulk actions.** A Select toggle on the toolbar puts
  checkboxes on every card; the bulk bar applies one status and/or score
  to the whole selection in a single request.
  - `POST /api/library/bulk` — auth + trusted origin + 6/min rate limit +
    100-entry cap + same field validation as single edits; per-entry
    outcomes (one failure never stops the rest); canonical updates only —
    no per-provider fan-out from a bulk click (the notice says providers
    catch up on the next import/sync), protecting provider rate limits.
  - Selected cards highlight; mobile: the bulk bar wraps, checkboxes
    sized for touch.

## [0.0.55] — 2026-12-28

### Fixed

- **CI `gates` job: generate the Prisma client before Preflight.** The
  generated client (`packages/db/src/generated`) is gitignored, so on a
  fresh checkout `pnpm install` alone leaves it absent and
  `node scripts/doctor.mjs --ci` failed with "Prisma client not
  generated" — every CI run since the client-generation check was added
  died at Preflight (~40 s in, before type-check/lint/test/build ever
  ran). The new explicit `pnpm db:generate` step sits between Install
  dependencies and Preflight; turbo's `^db:generate` dependency still
  covers the tasks that declare it. The `smoke` job needed no change
  (`pnpm dev` → turbo `dev` dependsOn `^db:generate` — confirmed passing).
- `.prettierignore`: exclude the untracked `.gh/` scratch directory
  (local PR-body drafts) so local `format:check` gates can't be broken
  by files CI never sees.

## [0.0.54] — 2026-12-27

### Added

- **Polish pass (UI + data portability).**
  - CSV/JSON export and file import now carry `country` (2-letter ISO
    origin) — closes the gap left when the column shipped: exports were
    losing the field the Manhwa/Manhua refinement depends on. Import
    coerces case (`kr` → `KR`) and rejects anything that isn't a 2-letter
    code (imports as null, never bogus data); +1 test (150 total).
  - Library toolbar shows a live "N of M titles match" summary (polite
    aria-live) — the filters' effect is visible without scrolling to the
    Load more block.
  - Library sort gains "Oldest year" (ascending counterpart to "Newest
    year"; unrated sort last).
  - Discover search is a real form: Enter or the new Search button
    submits immediately (the 400 ms debounce is cancelled; stale
    in-flight responses still dropped by the request-sequence guard) —
    the debounce keeps running for keystroke-as-you-type.

### Changed

- Smoke suite covers `/discover`'s signed-out redirect (was only covered
  by the library check pattern).

## [0.0.53] — 2026-12-18

### Changed

- **Import read-batching (MAL import perf).** A 2,643-title MAL import
  took ~53 min (~1.2 s/title) because every item paid 2–5 pooler round
  trips _before_ its two writes: a mapping findFirst (plus up to three
  more through the Manami fallback), a matchKey findUnique, and — on
  platform-id hits — another read. The reads are now bulk-prefetched per
  batch:
  - `bulkFindLibraryMappingIds` (mapping-resolver): one findMany per
    (kind, platform) for every candidate triple (the item's own id plus
    each Manami id), same null/unknown-platform/non-integer rules as the
    per-item path, same failure-soft behavior on unprovisioned tables.
  - `prefetchBatch` (import): one `libraryEntry.findMany` keyed by all
    matchKeys the batch can produce (computed with the exact same
    mappingId + Manami-canonical expression ingestItem uses).
  - `ingestItem` consults the prefetched maps when provided (single-item
    callers unchanged); a matchKey already ingested this batch bypasses
    the prefetch and live-reads, keeping in-batch synonym-merge semantics
    identical.
  - Wired into both `runPlatformImport` and `runFileImport`.
  - Per-item cost is now the two unavoidable writes (snapshot upsert +
    canonical merge); expected drop on a high-RTT deployment is roughly
    50–60% of wall time. Verified: 149/149 tests, full gates green.

## [0.0.52] — 2026-12-18

### Added

- **Score push-out to providers.** Ratings are no longer local-only:
  `ProgressMutation.set` gained a canonical `score` (0–10) and every write
  adapter converts it to the provider scale.
  - sync-core: `ProgressFields.score` (+ zod `0..10`, part of the
    "at least one field" refine); the push dispatcher's scope=all ingest
    now merges pushed scores into the canonical record too.
  - Adapters: MAL form `score` (int 0–10), AniList `score` ×10 with
    `scoreRawVariant: POINT_100` pinned (correct for users with POINT_10 /
    POINT_5 display settings — matches the POINT_100 we read on import),
    Kitsu `ratingTwenty` ×2 clamped 2..20 (unrated omitted — no 0-star),
    Shikimori user_rate `score` int, MangaBaka `rating` ×100 (0 = unrated).
    Simkl / MangaUpdates have no rating write in their push APIs — their
    fanout simply skips the field, as with progress they can't write.
  - Fan-out: `fanoutMutation` carries the canonical score to every mapped
    platform (manual edit, conflict resolution, sync-push scope=all);
    unrated entries push nothing.
  - +4 builder tests (AniList/MAL/Shikimori/Kitsu scales) + fanout score
    carry/skip tests; 143 → 149.

## [0.0.51] — 2026-12-18

### Added

- **Readable wishlist subtypes.**
  - `LibraryEntry.country` (nullable): AniList `countryOfOrigin` now rides
    in with every import and fills missing values on later re-imports
    (fillMissing), like the other metadata columns.
  - AniList import query fetches `countryOfOrigin`; other providers keep
    `null` — their format vocabularies already encode manhwa / manhua /
    light novel (MAL `manhwa`, `light_novel`).
  - New pure `lib/library/subtype.ts` `readableSubtype(kind, format,
country)`: maps every provider format vocabulary (AniList `TV_SHORT`,
    `ONE_SHOT`; MAL `light_novel`; Kitsu `movie`) to display labels and
    refines plain `MANGA` by origin — JP → Manga, KR → Manhwa, CN/TW →
    Manhua. Unknown formats pass through untouched; 5 tests.
  - Library UI: format chips, the Format facet and group-by-format show
    readable labels ("TV short", "Light novel", "Manhwa") instead of raw
    provider strings — the wishlist reads like a reading list, not
    alphabet soup.

## [0.0.50] — 2026-12-18

### Added

- **Isolated cPanel test deployment (Git-based, AfeesHost).**
  - `next.config.ts`: `output: "standalone"` — builds the
    self-contained server bundle; `next dev`/`next start` unaffected.
  - `deploy/passenger.cjs`: cPanel/Passenger startup adapter —
    normalizes `NODE_ENV`/`PORT`/`HOSTNAME` (pins `0.0.0.0` so shell
    `HOSTNAME` can't break the bind) then requires the standalone
    server. Missing bundle → actionable MODULE_NOT_FOUND.
  - `deploy/build.sh` + `deploy/copy-assets.mjs`: pinned-pnpm frozen
    install → turbo build (db:generate first) → stages `.next/static`
    - `public` into standalone (Next does not copy them; verified —
      without this every asset 404s). Heap capped at 1536 MB for the
      2 GB account limit.
  - `scripts/smoke-deploy.mjs`: deployment-acceptance smoke —
    **database up**, auth tables present, security headers + HSTS,
    release version, auth endpoints, signed-out redirects. GET-only,
    never mutates; `ALLOW_DEGRADED=1` for pre-database local runs.
  - `src/auth.ts`: `trustHost: true` — Auth.js v5 behind the
    Cloudflare→Apache→Passenger proxy chain (else production sign-in
    dies with UntrustedHost).
  - **`DEPLOY-TEST.md`**: full ordered guide — verified code facts,
    env-var inventory (names/purpose/required/server-vs-public only),
    private secret entry (cPanel env UI or git-ignored
    `apps/web/.env.production`), isolated Neon **test** branch +
    `db:push` with host check, cPanel Git + Node-app field values,
    OAuth callback table for the test domain, update flow, smoke
    commands, rollback, and a 9-item unknowns checklist to confirm
    with the host before risky steps. Production domain, Neon data,
    OAuth registrations and DNS are never touched.

### Verification

- `bash deploy/build.sh` green end-to-end; adapter served locally on
  PORT 3100/3102: landing200, security headers + prod HSTS, static
  assets 200, health degraded-without-DB as designed, `AUTH_SECRET`
  absence correctly fails auth with MissingSecret; `pnpm smoke`
  24/24 and deploy smoke 14/14 against the standalone server.
- Version → A0.0.50.

## [0.0.49] — 2026-12-18

### Added

- **Title synonyms + cross-ids via Manami anime-offline-database.**
  A work known as "Plaything" on one site and "A Sense of Enjoyment"
  on another no longer becomes two library entries. New
  `lib/library/title-synonyms.ts` fetches the Manami dataset (ODbL,
  © Manami contributors — served from GitHub _releases_ since
  2025-25, never vendored), builds a normalized-title → work index
  (24 h cache, in-flight dedupe, failure-soft), and hooks it into
  matching: **ingest** enriches `altIds` with Manami cross-ids
  (myanimelist/anilist/kitsu) and falls back to them for rosetta
  mapping resolution, and creates new entries under the canonical
  Manami title; **findEntryFor** expands a missed `title:` key to
  every synonym of the work — after the id index (imports pay the
  extra query only when platform ids also missed) and before the
  full-kind scan (single-item callers skip the O(rows) fallback).
  Platform imports, file import, and catalog add all funnel through
  these two points, so every path benefits. +7 tests (index build,
  source-URL id parsing, cache/TTL, failure-soft, URL stability).
- Version → A0.0.49.

## [0.0.48] — 2026-12-18

### Fixed

- **Stale-schema failures now say so (seen live).** An import run
  against an unmigrated database — with a dev server that had
  hot-reloaded the new `isAdult` code but never re-run `prisma
generate` — aborted with "Library storage is not available yet",
  pointing at the wrong problem. Every store failure is now classified
  (`lib/library/schema-errors.ts`): client/DB schema disagreement
  (P2022, `Unknown argument`, column-missing messages) reports
  **"Library schema is out of date — run `pnpm db:push`, then restart
  `pnpm dev`"** through import outcomes, the library's degraded
  banner, and stats; genuine outages keep the old message. Unit-tested
  so a real outage is never misdiagnosed as a schema problem.
- Version → A0.0.48.

## [0.0.47] — 2026-12-18

### Added

- **Library export (CSV / JSON).** Two toolbar buttons dump the whole
  library to a downloadable file — flat rows with titles (all three),
  status, progress, score, genres, season/year/format, 18+ flag,
  cover URL, and cross-platform ids (altIds). CSV is RFC4180-escaped;
  JSON keeps native arrays/objects. Built client-side from loaded
  data; no server round-trip.
- **Library import from file.** "Import file" in the toolbar accepts
  CSV (header row required) or a JSON array of the same rows the
  exporter writes — format is auto-detected. Rows merge through the
  normal ingest pipeline under the Anime-Planet platform identity, so
  **re-importing your own export updates entries instead of
  duplicating them** (title+kind match). Status aliases (ptw, on
  hold, reading, …) are accepted; unusable rows are skipped with
  warnings. Same live progress bar as platform imports, 5
  files/min/user, 10 MB / 20,000-row caps.
- Version → A0.0.47.

## [0.0.46] — 2026-12-18

### Fixed

- **MyAnimeList Test-connection probe (HTTP 404).** The probe asked
  `GET /v2/users/me`, a path MAL v2 does not have — it answers 404,
  so the button reported "MyAnimeList probe failed (HTTP 404) — your
  token was not judged" for perfectly healthy links. It now calls
  `/v2/users/@me`, the documented current-user endpoint already used
  by the connect callback and the importer. Regression tests: the
  404 fallback message + a source guard that the probe URL stays on
  `@me`.
- Version → A0.0.46.

## [0.0.45] — 2026-12-18

### Added

- **Multi-select filters with per-filter exclude mode.** Every
  categorical toolbar filter (Kind, Status, Genre, Season, Year,
  Format) is now a checklist dropdown with a **≠ toggle**: select
  several values and flip to "everything EXCEPT these" — e.g. show the
  whole library except Winter and Spring. Empty selection = no
  restriction; the pure matching core (`lib/library/filter-match.ts`)
  is unit-tested (+3 tests). Free-text search and conflicts-only keep
  their behavior.
- **18+ filter (Content).** New `isAdult` column on `LibraryEntry`
  (**REQUIRED: run `pnpm db:push` after pulling**), populated from
  AniList `isAdult` and MyAnimeList `nsfw` on import (existing rows
  flip on the next re-import; the flag only ever turns ON). The
  Content filter shows SFW-only / 18+-only / everything.
- **Score editing.** The library edit panel gains a Score (0–10)
  field; `POST /api/library/update` validates and stores it with the
  usual human-edit stamp (`progressSource: "web"` — imports won't
  clobber it). Local to the record for now; pushing scores out to
  providers is a follow-up (the fan-out currently carries progress +
  status).
- Version → A0.0.45.

## [0.0.44] — 2026-12-18

### Added

- **Sync (queue-flush) progress bar.** The offline queue's flush is a
  serial loop of provider pushes (up to 500 titles) that previously
  showed only a status line. `flush` now emits per-title counters to
  an in-memory store (`lib/flush-progress.ts`, +2 tests) and the
  dashboard polls `GET /api/sync/queue/progress` while its POST runs →
  determinate bar (“Syncing anilist — 3/17 title(s) · 1 failed”),
  stale-run fallback, `role="status"`. Per-card Save & sync keeps its
  inline Saving… state (single fast writes don't need a bar).
- Version → A0.0.44.

## [0.0.43] — 2026-12-18

### Fixed

- **Cover images no longer render broken-image artifacts.** Provider
  CDNs move and old imports carry dead URLs; library and discover
  `<img>` elements now swap to a neutral placeholder on load failure
  (`lib/cover-placeholder.ts`, once, no per-card state).

### Added

- **Live import progress bar.** `runImport` emits per-platform /
  per-item counters to an in-memory store (`lib/library/progress.ts`,
  +2 tests); the library page polls `GET /api/library/import/progress`
  (auth'd, 2/s bounded) while its POST runs and renders a determinate
  bar (“Importing myanimelist — 420/2643 titles · 16%”) with an
  indeterminate pulse during fetch phases. Stale runs (crashed or
  recycled process) fall back to the pulse instead of hanging.
  Sync pushes already show per-card Saving… states from the stepper.
- Version → A0.0.43.

## [0.0.42] — 2026-12-18

### Changed

- **Dashboard: one wave of reads.** Library stats now ride the same
  `Promise.all` as trackers/history/activity instead of running as a
  second sequential block — one fewer database round-trip group per
  dashboard render (matters most on high-latency links, where each
  block costs a full RTT to the database).
- Version → A0.0.42.

## [0.0.41] — 2026-12-18

### Fixed

- **Test-connection tells the truth during outages.** A live DNS blip
  (`getaddrinfo EAI_AGAIN`) produced “MyAnimeList rejected the stored
  token.” and every other branch said “rejected” for _any_ failure.
  New `lib/probe-failure.ts` (pure, +4 tests) splits the outcomes:
  400/401/403 → honest rejection (Disconnect → Connect); 429 →
  “rate-limiting — not judged”; 5xx → “provider issues — not a token
  problem”; thrown network/timeout errors → “unreachable — not
  judged”. All seven branches + the outer catch use it.
- **DNS outages stop stacking into 25–36 s pages.** The pg pool now
  sets `connect_timeout=3` (string-appended to DATABASE_URL), so each
  failed attempt during a resolver outage is bounded instead of
  waiting on the OS timer across sequential auth/library reads.
- **Boot probe retries once** (1 s later) before declaring the
  database unreachable — transient `EAI_AGAIN` at dev startup heals
  itself and no longer prints a false alarm.
- **DNS-specific guidance** in the auth/boot hints and a new
  **doctor DNS preflight**: `pnpm preflight` now resolves the database
  host first and, on `EAI_AGAIN`/`ENOTFOUND`, says “resolver problem —
  restart the router or set DNS to 1.1.1.1 / 8.8.8.8”, instead of
  timing out into a misleading “tables missing” investigation.
- Version → A0.0.41.

## [0.0.40] — 2026-12-18

### Fixed

- **Imports: rate-limit retry + self-explaining errors.** All seven
  full-library importers now fetch through one `importFetch` wrapper
  (`importers/http.ts`): 429 honours `Retry-After` (5xx and network
  blips too, exponential backoff, 3 retries, 15 s per-attempt timeout),
  and a final failure throws with **method + path + status + the first
  200 chars of the response body** — AniList’s 429 during import is
  retried instead of aborting the run, and the other failures
  (Shikimori 404, Kitsu 400, Simkl 412, MU 405) now name the exact
  endpoint and quote the body that explains what went wrong.
- **Import speed: O(n) instead of O(n²).** `runImport` builds one
  `platform:externalId → entryId` index from the user’s existing rows
  before the run; `findEntryFor` does O(1) lookups against it (a miss
  is authoritative — no per-item full-kind table scan over the pooler),
  newly created entries register themselves so in-batch duplicates
  dedupe, and cross-id hits **backfill `matchKey`** so the next
  import’s primary lookup succeeds. The 2643-item import that took
  69 minutes was dominated by rescanning every row for every item.
- **Library page:** the three independent reads (entries, hierarchy
  prefs, connected trackers) load in parallel, and the list renders a
  **48-card window with “Load more”** instead of SSR-ing all 2643 cards
  (31.6 s of React render per visit). Filters/sort reset to page one.
- **Dashboard:** stats are counted in SQL (`count`/`groupBy`) instead
  of loading every library row just to count it.

### Added

- **/status shows database size** — `pg_database_size` on the Database
  card (best-effort, null when the host disallows it), so “is the
  database storage full?” is answerable at a glance.
- Version → A0.0.40.

## [0.0.39] — 2026-12-18

### Fixed

- **"MyAnimeList rejected the stored token" from Settings → Test
  connection was a false alarm.** The test route probed MAL's
  `/users/me` with the RAW stored access token — but MAL access tokens
  expire, so every link older than the token lifetime failed the probe
  even though sync/import were rotating the token correctly through
  `lib/mal-refresh.ts` (the Shikimori and MangaBaka branches in the
  same route already refreshed first; MAL had been left out). The MAL
  branch now does the read-through refresh first, reports
  "connection not active" when rotation fails, and only says
  "rejected the stored token" when a freshly rotated token is still
  refused — i.e., when the link is genuinely dead and Disconnect →
  Connect in Settings is the fix.
- **MAL refresh hardened against the double-spend that BRICKS links:**
  MAL rotates refresh tokens (the old one dies when a new one is
  issued). Two concurrent requests that both saw "expired" would spend
  the same refresh token twice — the second got `invalid_grant` and
  the stored pair was permanently dead. Rotation is now single-flight
  per user (all callers share one in-flight promise), the failure log
  names invalid_grant as "reconnect required", a rotation response
  that omits `refresh_token` no longer NULLs the credential we
  refresh with, the token endpoint call has an 8s timeout, and a
  pure `isMalTokenExpired()` decision (missing expiry = expired,
  5-minute buffer) carries 3 unit tests — web 100/100.
- **Push retry on premature 401** — if MAL rejects a token our clock
  still considers valid (revocation, password change, skew), the
  adapter now force-rotates once and retries the PUT once; a second
  401 fails honestly as `unauthorized` instead of retrying blindly.
- Version → A0.0.39.

## [0.0.38] — 2026-12-18

### Added

- **/discover — catalog search + add (the tracking-service loop).**
  Search the global anime/manga catalog by title (AniList public
  GraphQL — no token needed; English/romaji/native titles, format,
  year, episode/chapter totals, community score, description) and add
  any result straight into your library. Before this, a title could
  only enter the record by importing it from a tracker you already
  used — Discover makes the service standalone. Debounced
  search-as-you-type (400 ms, latest-wins sequencing), anime/manga
  toggle, cover grid, per-card Add with "✓ In library" flip and a
  notice bar with a Library shortcut. New "Discover" buttons on the
  Library and Dashboard headers.
- **POST /api/library/add** — validated by the pure
  `lib/catalog/add.ts` parser (ids numeric-only, titles clamped,
  genres capped, cover must be http(s), year/season/total ranges —
  nothing untrusted reaches Prisma; unknown status falls back to
  "planned", so an Add can never claim progress the user didn't ask
  for). Ingests with the new `existingBehavior: "keep"` option: if
  the title is already tracked the route returns the existing entry
  **untouched** — a fresh catalog snapshot carries progressAt=now and
  would otherwise win the newest-first merge and silently clobber real
  progress with "planned". Cross-platform fan-out stays empty for
  fresh adds (the only id held is AniList's own, and fanout never
  pushes a platform its own value); normal imports attach the other
  platforms' ids later.
- **GET /api/catalog/search** — auth + 30 req/min/user rate limit +
  60 s in-process cache (search-as-you-type must not burn AniList's
  ~30 req/min budget); upstream failures surface as human 502
  messages. AniList field conventions copied from the existing
  importer so a Discover add and a later AniList import dedupe to one
  record.
- Catalog mapper + add parser unit-tested (9 tests: full-row mapping,
  title fallbacks, HTML description stripping, payload acceptance,
  junk rejection, clamp/filter rules) — web 98/98.
- Version → A0.0.38.

## [0.0.37] — 2026-12-18

### Added

- **Quick status control on every library card** — the passive status
  badge is now a live select (No status / Planned / Watching /
  Completed / On hold / Dropped; labels adapt to Reading for manga).
  One change saves through the same `/api/library/update` + fan-out
  path as the full edit panel, so the card and "Save & sync" can never
  disagree. Single source of truth (`STATUS_OPTIONS`) shared with the
  edit panel.
- **Episode/chapter stepper on every card** — `− Ep. 12 / 24 +`
  (manga: `− Ch. 5 / 100 +`, volume shown alongside). One tap marks
  where you are; bounds are enforced by a new pure helper
  `lib/library/progress.ts` (never below 0, never above a known
  total, unknown total = unbounded, first "+" from untracked = 1) with
  5 unit tests. Hard in-flight guard (ref) prevents double fan-outs
  from rapid clicks; buttons disable while saving; failures surface in
  the existing notice bar. Actions row now wraps for narrow viewports.

### Changed

- The full Edit panel remains for exact values (type a precise
  episode/chapter/volume, remove the title) — the quick controls cover
  the everyday "bump episode / flip status" loop without opening it.
- Version → A0.0.37.

## [0.0.36] — 2026-12-18

### Fixed

- **The actual outage, proven and fixed: Node's multi-family connect
  race.** `pnpm db:doctor` on the reporter's machine showed the exact
  split: DNS ✓ (3×A + 3×AAAA), default dual-stack TCP → `ETIMEDOUT`
  on every IPv4 and `ENETUNREACH` on every IPv6, dual-stack TLS →
  timeout — while **forced-IPv4 TLS completed with TLSv1.3 and a
  trusted cert valid to 2027**. The endpoint is healthy; Node's
  happy-eyeballs path is what fails (Rust's engine never takes it —
  which is why `prisma db push` worked while every JS/pg connection,
  including the app's driver-adapter probe, died with an empty
  message). `dev` and `start` now bake
  `NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection"`
  so plain `pnpm dev` connects over the proven-good path. Verified:
  flags parse under NODE_OPTIONS, dev boots, smoke 21/21.
- **db:doctor verdict no longer contradicts its own evidence** — the
  "nothing is listening" branch used to win even when step 6 (forced
  IPv4) succeeded; the dual-stack verdict now fires first and prints
  the exact fix command. New step 3 (TCP family:4) makes the split
  visible one layer earlier, and connect timeouts went 5s → 10s for
  long-RTT retransmit headroom.
- Version → A0.0.36.

## [0.0.35] — 2026-12-18

### Fixed

- **`pnpm db:doctor` now works from `apps/web`** — the script was only
  registered in the root `package.json`, so running it from the
  directory operators actually live in (where the dev server starts)
  failed with `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL Command "db:doctor"
not found`. A delegate script in `apps/web/package.json` runs the
  same root-level tool (the doctor resolves its own repo root, so both
  entry points behave identically); `pnpm -w db:doctor` also works
  from any workspace folder. README documents all three. Verified all
  three paths live (dead-port → ECONNREFUSED verdict, exit 1).
- Version → A0.0.35.

## [0.0.34] — 2026-12-18

### Added

- **`pnpm db:doctor` — one-command database connectivity bisect**
  (`scripts/db-doctor.mjs`, Node built-ins only). Walks the exact
  ladder a real outage failed on: redacted URL summary (host:port/
  db/sslmode, never the password) → DNS A/AAAA → TCP → TLS with
  verification (what pg does with `sslmode=require`) → TLS without
  verification (splits certificate/CA problems from transport) →
  TLS forced IPv4 (splits broken-IPv6 `AggregateError` — the classic
  empty-message error — from real TLS failures). Every failure dumps
  name/code/message/OpenSSL reason/verifyError/nested errors/stack,
  and a verdict block maps the pattern to the likely fix (CA store,
  `--dns-result-order=ipv4first`, port 6543 vs 5432, firewall).
  Exit code 0/1 — scriptable. Documented in the README commands.
- **Redacted database target on every failure surface** — new
  `databaseTarget()` helper (`host:port db=… sslmode=…`, never
  user/password) renders under the /status Database card (even when
  up), inside the /auth/error unreachable box, and as a
  `[target: …]` bracket in the `[boot]` line and `[auth][hint]`.
  Operators can now see WHICH endpoint the server dials — the
  shell-env-vs-file / missing-port class of bug is visible without
  opening `.env.local`. Verified live: target shown, password and
  AUTH_SECRET never present in the HTML.

### Fixed

- **shortReason v3 — codes and empty-message class names** — a real
  Neon failure surfaced as an error with `message: ""` (Node TLS
  quirk), leaving the cause-walker with only Prisma's bare header.
  The walk now also collects `code` (`ECONNREFUSED`, `ETIMEDOUT`, …)
  and, for empty-message typed errors, the class name
  (`AggregateError` — plain `Error` is skipped as noise), so even a
  fully silent error tree prints something diagnosable. Four new
  tests (84/84 web total).

### Notes

- User's machine bisect so far: shell env clean, file URL correct
  (Neon pooler, sslmode=require), app probe outside Next fails the
  same way, raw Node TLS fails with an EMPTY message while Rust's
  `prisma db push` connects fine → environment-layer split; `pnpm
db:doctor` is now the one command that names the layer.
- Version → A0.0.34.

## [0.0.33] — 2026-12-18

### Fixed

- **Database-failure reasons now survive the cause chain** — a real
  Neon outage rendered on every surface as the useless bare header
  `Invalid prisma.$queryRaw() invocation:` because Prisma buries the
  actual cause (TLS, DNS, auth, dual-stack `AggregateError`) in
  `cause` / `meta.driverAdapterError` / `errors[]`. `shortReason()`
  now walks the whole tree (same idea as the auth logger's
  `rootCauseMessage`), picks the diagnostic fragment
  ("Can't reach database server at host:port", "password
  authentication failed…", "connect ETIMEDOUT…") and keeps the
  180-char single-line contract — so `[boot]`, `[auth][hint]`,
  `/status` and `/auth/error` all name the real failure. Six
  regression tests pin the behaviours (code-frame extraction, bare
  header + cause, meta-only detail, AggregateError, string throws,
  cap).
- **SyncActivity audit logging no longer drowns output** — the
  best-effort `syncActivity.create` catch printed the full
  PrismaClientKnownRequestError (40+ lines) per assertion; DB-less
  test runs produced hundreds of lines of P1001 noise. Now one
  compact line with the shortReason fragment in dev/prod, and
  silence in test context (the suite is DB-less by design via the
  module's localhost mock fallback).
- **Turbopack whole-project tracing warnings on `next build`** —
  `env-scan.ts`'s intentional dynamic `existsSync`/`path.join`
  discovery triggered three "Dynamic filesystem access causes
  tracing of the whole project" warnings, which Next flags as a
  deployment size/failure risk. Added `turbopackIgnore` markers at
  the call sites (runtime behaviour unchanged); build now emits
  zero of these warnings.

### Notes

- User's machine: `pnpm db:push` reaches Neon and reports schema in
  sync; all 21 smoke checks + 74→80 tests pass there. The dev
  server's DB failure is now diagnosable via the cause-aware reason
  (bisect steps: shell-vs-file DATABASE_URL, app probe outside
  Next). Tests' `127.0.0.1:5432` P1001 = the documented mock
  fallback, not a bug (now silent). Plasmo's post-build registry
  version check timing out is a network flake — the extension build
  itself succeeded.
- Version → A0.0.33.

## [0.0.32] — 2026-12-18

### Added

- **Security headers on every response** — a single documented
  `SECURITY_HEADERS` block in `apps/web/next.config.ts` applied via
  `headers()`: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  CSP limited to non-breaking directives (`frame-ancestors 'none'`,
  `base-uri 'self'`, `form-action 'self'` — script/style CSP deliberately
  omitted so Turbopack/Next inline styles and dev eval keep working),
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`
  with camera/microphone/geolocation/payment/usb/browsing-topics all off,
  `Cross-Origin-Opener-Policy: same-origin`, and HSTS
  (`max-age=63072000; includeSubDomains`) only for production builds.
  Verified live on pages **and** static assets; the extension's CORS
  preflight still answers 204. Each omission is justified in comments.
- **Smoke checks for the library + queue-flush endpoints** — 7 new
  checks (14 → 21): `GET /library` → 307, `GET /status` → 200, and
  401s for `GET /api/library`, `POST /api/library/{import,update,remove}`
  and `POST /api/sync/queue/flush` (auth must precede validation).
  All 21 pass against a live dev server; CI's smoke job now exercises
  the turn-36/37 routes on every PR.

### Fixed

- **`src/proxy.ts` header duplication** — the proxy set its own
  per-request header subset whose older, shorter `Permissions-Policy`
  (`camera/mic/geo` only) silently overrode the config value, and its
  unconditional HSTS fired even in dev. Headers now live only in
  `next.config.ts`; the proxy keeps auth short-circuit + correlation
  ids. `PROTECTED_PAGES` gains `/library`, so it redirects with a real
  307 from the pipeline before any HTML streams (the posture the proxy
  comments already document for dashboard/settings).

### Notes

- **TypeScript 7.1.2 evaluated and reverted (bounded attempt)** — all
  8 workspace `typescript` entries bumped; `pnpm install` clean and
  `check-types` passed 5/5 on 7.1.2, but `typescript-eslint` hard-refuses
  TS >= 7 (peer `>=4.8.4 <6.1.0`; upstream issue #10940 open, no canary
  with support), breaking the `pnpm lint` gate. Reverted to 5.9.2; the
  upgrade becomes an 8-file bump the day typescript-eslint ships support.
- Version → A0.0.32.

## [0.0.31] — 2026-12-18

### Added

- **Connection-failure reasons on every database surface** — probes
  stopped at "unreachable"; now they carry the driver's own secret-free
  message (Prisma/pg name the host and port, never the password), so
  "database unreachable" becomes e.g. `Can't reach database server at
db.xxx:5432`:
  - `[boot]` line at server start (`instrumentation.ts`);
  - the one-shot `[auth][hint]` in the dev terminal (`auth.ts`);
  - the /status degraded badge (new `reason` on `probeDatabase`);
  - the /auth/error live-diagnosis box.
    Shared `shortReason()` helper (lib/auth-tables) keeps the wording
    identical everywhere; health JSON stays booleans-only by contract.

### Fixed

- **/auth/error no longer contradicts its own diagnosis**: the
  Configuration code's static "Run pnpm db:push" fix now follows the
  live probe — unreachable → verify `DATABASE_URL` connectivity first
  (db:push would fail the same way), tables present → `pnpm preflight`,
  missing → `pnpm db:push`. The unreachable box also prints the
  connection error under the message.
- **/status missing-tables banner could render an empty list** when the
  auth probe itself failed (unreachable masquerading as `!ok`) — the
  banner now excludes the unreachable state; the degraded badge shows
  the reason instead.

## [0.0.30] — 2026-12-18

### Added

- **Boot-time auth-tables probe** (`src/instrumentation.ts`): one line
  the moment any server instance starts — `auth tables OK` /
  `auth tables missing (…) — run: pnpm db:push` /
  `database unreachable — check DATABASE_URL` — so a fresh clone learns
  about a never-pushed schema before the first sign-in instead of from a
  stack trace. Never throws, races a 4 s timeout (a hanging database
  cannot stall startup), prints table names and statuses only.
- **Actionable auth logger** (`auth.ts`): a NextAuth `logger.error`
  override — `AdapterError`/`SessionTokenError` now print as ONE compact
  line each with the root-cause message plus a ONE-SHOT probe-backed
  `[auth][hint]` naming the fix (`pnpm db:push` / `DATABASE_URL` /
  `pnpm preflight`). Replaces ~100 lines of duplicated node_modules
  stacks per page load (the exact noise a stale session cookie produced
  on every render). Other error codes keep their stack.

### Fixed

- **Cause-chain loss for non-Error rejects**: the Neon serverless driver
  rejects with a plain object (`{ message: "Received network error…" }`),
  not an `Error`, so an `instanceof Error`-only walk dropped the only
  human-readable line the failure had. The walker now unwraps Auth.js's
  `{ err, …meta }` wrappers and reads `.message`/`.msg` off plain
  objects — verified against the real adapter failure shape.

## [0.0.29] — 2026-12-18

### Added

- **Queue flush — the offline queue's missing exit door**
  (`POST /api/sync/queue/flush`): drains the reconciled queue through the
  live push dispatcher as **one merged write per title** (never N
  conflicting pushes); successful titles leave the queue, failures stay
  for retry. `flushPlan`/`removeGroup` are pure and unit-tested
  (`sync-queue.test.ts`, 6 cases incl. idempotent enqueue, the 500 cap,
  per-field newest-wins resolution). Dashboard playground gains a
  **Flush to platforms** button with a per-attempt report.
- **Manual edit of the record** (`POST /api/library/update`): the /library
  Edit panel writes status + episode/chapter/volume (kind-checked),
  stamps `progressSource: "web"` with `progressAt = now` so the next
  import's newest-wins rule respects the human, clears a pending
  decision, and **fans the corrected truth out to every mapped platform**.
- **Remove from library** (`POST /api/library/remove`): confirm-then-delete
  with ownership enforced via `deleteMany({ id, userId })` (states
  cascade) — foreign ids answer 404, never a delete.
- **Dashboard library card**: live record pulse (totals, anime/manga
  split, watching/reading, completed, conflicts-need-decision badge) with
  an Open library shortcut; hidden on pre-migration deployments.
- **Status page: library-storage readiness row** — green when the
  additive tables exist, amber + the `pnpm db:push` fix when not (same
  posture as the auth-tables banner; probe never throws).
- **Settings → Library link** in the App section.

### Changed

- **/library UX**: cover thumbnails (lazy `<img>` with an explicit
  eslint rationale — provider CDNs can't ride next/image's allowlist),
  letter fallback; inline **Edit** panel per card (status select +
  kind-aware progress inputs + Save & sync / Cancel / Remove);
  filters re-laid-out as a responsive 1→2→3→4-column grid for phones;
  hierarchy editor remounts when the saved order changes so arrow-state
  never drifts from what's persisted.
- **Test wiring hardened**: the web test script now globs its suites
  (`src/lib/*.test.ts` + adapter/library/importer dirs) — new tests are
  picked up automatically instead of requiring a manual script edit.

### Fixed

- Unused `Platform` import in `sync-queue.ts` (kept lint at zero
  warnings).

## [0.0.28] — 2026-12-18

### Added

- **Library service — one record of what you're watching and reading,
  synced across every connected platform** (hub + fan-out, per-media
  authority):
  - **Schema** (additive; `pnpm db:push` required): `LibraryEntry` (one
    row per title, per-user unique `matchKey`, english/romaji/japanese
    titles, canonical status + episode/chapter/volume/score with
    `progressSource`/`progressAt`, `needsDecision`, per-entry
    `customHierarchy`, genre/season/year/format facets, `platformIds`
    cross-id map), `LibraryPlatformState` (one snapshot per platform),
    `UserProfile.animeHierarchy`/`mangaHierarchy`.
  - **Hierarchy policy** (`sync-core/hierarchy.ts` + 6 tests): shipped
    default **MyAnimeList-first for anime AND manga**, user-configurable
    per kind (`POST /api/library/hierarchy`), per-entry override wins
    over both; `moreCorrect()` implements the agreed conflict rule —
    **newest update decides, strict hierarchy breaks ties, unranked vs
    unranked asks the user**.
  - **Merge engine** (`lib/library/merge.ts` + 11 tests): first-adopt,
    same-platform adopt, >1s-newer wins either direction, otherwise the
    hierarchy tiebreak → `needsDecision` when it can't decide.
  - **Cross-platform matching** (`lib/library/match.ts` + 4 tests):
    rosetta mapping id → stored platform ids and importer cross-ids
    (AniList `idMal`, Simkl MAL id, MangaBaka source ids) → normalized
    title — re-imports are idempotent.
  - **Seven full-library importers** (`lib/library/importers/`): AniList,
    MyAnimeList, Kitsu, Shikimori, Simkl (anime-only), MangaUpdates,
    MangaBaka (manga-only) — paged list queries with provider pacing,
    pure normalize functions under fixture tests; shared Kitsu token
    helper (`adapters/kitsu-credentials.ts`) used by push and import.
  - **Fan-out** (`lib/library/fanout.ts` + 4 tests): after an accepted
    push or a conflict choice, the canonical record pushes to every other
    mapped platform through `pushMutation` — per-target failures are
    isolated and reported, never abort the rest.
  - **API**: `GET /api/library` (record + effective hierarchies),
    `POST /api/library/import` (all platforms or a subset, 5/min,
    per-platform outcomes), `POST /api/library/resolve` (ask-user pin →
    adopt → fan-out), `POST /api/library/hierarchy` (save the user's
    order); `POST /api/sync/push` gained **`scope:"all"`** (default
    `"platform"` keeps today's single-provider behavior) which records
    the mutation and fans it out after the provider accepts.
  - **`/library` UI**: filter by kind/status/genre/season/year/format +
    free-text search across all three name forms; group by genre, season,
    format, status or year; sort by updated/title/progress/score/year;
    per-platform snapshot chips with the trusted source marked; the
    ask-user conflict prompt; ▲▼ hierarchy editors for anime and manga;
    one-click import with per-platform outcomes; honest degraded card
    when the library tables aren't migrated yet.

### Fixed

- Kitsu library-entry `rating` arrives as a string — coerced before use
  (a string score produced `NaN` in the record).
- AniList normalize tolerates absent `title`/score fields (total
  function — a partial payload never throws).

## [0.0.27] — 2026-12-18

### Changed

- **Quality pass over the sync-push engine** (first of the agreed
  sync → quality → deployment sequence):
  - **Pure request builders extracted** from the adapters and pinned by
    unit tests (`adapters/builders.test.ts`): AniList dynamic-variable
    construction (never declare a variable that can arrive null), MAL
    form body (kind-split fields + create-safe derived status), MU list
    id selection + update body (status-only updates preserve the read
    chapter — no rewinds), Simkl episode deltas (known count → exact
    add/remove ranges; unknown count → idempotent full add, never a
    guessed remove), Shikimori per-kind overrides.
  - **Dispatcher status contract under test**
    (`sync-push.test.ts`): `pushMutation` now accepts an injectable
    `AdapterRegistry`; 11 cases cover 200/400/401/403/404/429/501/502
    including read-only adapters, adapter throws (never propagate), and
    the unknown-failure → 502 default.
  - **Lint warning fixed** — unused `existsSync` import removed from
    `next.config.ts` (stale comment corrected); the repo now lints with
    **zero warnings**.
  - **Dead code removed** — `lib/trackers/types.ts` (the pre-engine
    `TrackerProvider` / `UserAnimeList` contract, referenced nowhere;
    superseded by sync-core's `PlatformAdapter`).

## [0.0.26] — 2026-12-18

### Added

- **Sync push engine (multi-platform library writes)** — the documented
  follow-up to the connect flows, shipped as `POST /api/sync/push`:
  - **`@otaku-sync/sync-core` adapter contract activated** —
    `PlatformAdapter.applyProgress(mutation, ctx)` now carries an
    `ApplyContext` (whose stored credentials to use; mutations stay
    user-less on the wire so mobile/desktop/extension serialize the same
    shape), and the dead `anime-oshi` platform was dropped from
    `PLATFORMS` (integration reverted in 0.0.25).
  - **Seven platform adapters** (`lib/trackers/adapters/`), reverse-
    engineered from the reference integrations (MALSync single.ts
    `_sync()` for AniList/MAL/Kitsu/Shikimori/Simkl/MangaBaka; Mihon's
    `MangaUpdatesApi.kt` for MU): AniList `SaveMediaListEntry` (dynamic
    GraphQL variables — an omitted field must never arrive as null),
    MAL `PUT /{anime|manga}/{id}/my_list_status` (form-urlencoded, kind-
    split fields), Kitsu library-entries POST/PATCH (JSON:API), Shikimori
    `v2/user_rates` POST/PUT (existing rate spread back so progress-only
    pushes never clobber status/score), Simkl `add-to-list` +
    `sync/history` delta add/remove (idempotent 1..N fallback when the
    watchlist carries no count), MangaUpdates `lists/series[/update]`
    (array bodies, numeric list ids 0–4, 412 → throttled), MangaBaka
    `my/library/{seriesId}` PATCH/POST.
  - **Honest capability handling** — anidb/anime-planet answer 501 (no
    adapter), Simkl/MU/MangaBaka reject the wrong media kind with 400,
    missing credentials → 403, provider rejections → 502 (bodies logged,
    never echoed); `SyncActivity` audit rows (PUSHED/FAILED_UPDATE).
  - **Shared status vocabulary** — one pure `status-maps.ts` table per
    platform (MAL anime≠manga, Simkl `hold`/`plantowatch`, MU list ids,
    MangaBaka `plan_to_read`) with round-trip unit tests.
  - **Token read-through** — adapters reuse the existing `getValid*`
    refresh helpers (MAL/Simkl/Shikimori/MangaBaka) plus a matching
    Kitsu rotation; AniList/MU use their stored tokens as-is.
  - Origin guard + CORS headers extracted to `lib/origin-guard.ts`
    (shared with the legacy `POST /api/sync` webhook, unchanged).

## [0.0.25] — 2026-12-18

### Removed

- **AnimeOshi integration (sign-in + tracker connect)** — the full
  surface shipped in `0.0.24` (PR #20) is reverted (#21) until a
  team-issued `ANIMEOSHI_CLIENT_ID` exists: AnimeOshi has no
  self-serve developer portal, their consent page validates ids only
  at token exchange, and their listed `engineering@kasagilabo.com`
  support address bounces (unpostable Google Group), so live client
  registration is blocked. All files, wiring, docs rows, env keys,
  and doctor checks return to the `0.0.23` surface; the other seven
  connect flows are unaffected. Restore by reverting this removal
  (or re-applying PR #20) once the id arrives.

## [0.0.24] — 2026-12-21

### Added

- **AnimeOshi integration (sign-in + tracker connect)** — eighth
  platform and the sixth OAuth flow, closing the viable set of the
  final four platforms (AniDB and Anime-Planet remain documented as
  blocked). Contract reverse-engineered from the reference
  integration (MALSync PR #4224, merged 2026-11-02) and verified
  against the live consent page:
  - **Public client + PKCE S256** — `ANIMEOSHI_CLIENT_ID` +
    `ANIMEOSHI_REDIRECT_URI` only (there is **no client secret** and
    the flow sends **no scope parameter**; the reference sends none
    and the provider documents none). Consent
    `www.animeoshi.com/oauth/consent`, token
    `www.animeoshi.com/api/anime/v1/oauth/token`, identity
    `GET …/external/profile` → `username` (stable account key).
  - **No self-serve developer portal** — client_ids are issued by the
    AnimeOshi team (MALSync's is the literal string `malsync`);
    README/.env.example say exactly that instead of inventing a
    registration URL.
  - `lib/animeoshi.ts` — exchange/refresh/profile with the reference's
    exact four token fields (public client), `AnimeoshiAuthError` for
    401/403, identifying User-Agent.
  - `lib/animeoshi-refresh.ts` — refresh semantics matching the
    provider's unpublished token lifetime: trust the stored access
    token until a known expiry passes (5-min buffer) or the API
    rejects it (401 → rotate-once, MALSync behavior); conditional
    persist + conflict re-read so concurrent rotations never clobber
    the newer pair.
  - `api/connect/animeoshi[/callback]` — the shared OAuth template:
    15 starts/min/IP, state+verifier cookies (HttpOnly/lax/600s),
    booleans-only handshake log, dual-purpose contract (signed-out →
    provision + auto-link via
    `animeoshi-<username>@users.otaku-sync.local`; signed-in → link),
    303 → `/dashboard?connected=animeoshi`.
  - Wired through: 2-key landing gate + red button + flash, dashboard
    AnimeOshi card (AO), `ALLOWED_PLATFORMS` on DELETE + Test (profile
    probe with 401 → rotate → retry), setup-status row,
    `providers.animeoshi` health, Settings label/order, env-scan +
    next.config `CREDENTIAL_KEYS`, doctor optional/empty lists
    (half-pair check deliberately skipped — pairing the id with the
    pre-filled redirect would flag every fresh install), both
    `.env.example` blocks, README setup row 9 (Vercel→11), docs key +
    ROUTES + registration tables, feature-audit rows.

## [0.0.23] — 2026-12-21

### Added

- **MangaBaka integration (sign-in + tracker connect)** — seventh
  platform and the fifth OAuth flow: a confidential **Web** client with
  mandatory **PKCE S256** against the official OIDC provider
  (discovery: `mangabaka.org/.well-known/openid-configuration`).
  Registration: `mangabaka.org/my/apps/new` → `MANGABAKA_CLIENT_ID` /
  `MANGABAKA_CLIENT_SECRET` / `MANGABAKA_REDIRECT_URI`.
  - `lib/mangabaka.ts` — consent (`/auth/oauth2/authorize`), token
    exchange + refresh (`/auth/oauth2/token`), userinfo identity
    (`sub` + `name` — also MangaBaka's own token validator, so the
    Test probe is authoritative), 7-day access tokens (prefers the
    published `expires_at`), scopes `openid profile library.read
offline_access` (openid mandatory; library.write deferred until
    sync push ships).
  - `lib/mangabaka-refresh.ts` — rotation done exactly per the
    guide's sharp edges: each refresh retires the old refresh token
    and **reusing a retired one revokes every grant for that user**,
    with **no grace window** for concurrent refreshes. The module
    never retries a failed refresh with the same token, persists the
    rotated pair with a conditional update (only if the stored token
    is still the one used), and re-reads on conflict so a losing
    worker serves the winner's fresh access token instead of failing.
  - `api/connect/mangabaka[/callback]` — the Shikimori template:
    15 starts/min/IP, state+verifier cookies (HttpOnly/lax/600s),
    booleans-only handshake log, dual-purpose contract
    (signed-out → provision + auto-link via
    `mangabaka-<sub>@users.otaku-sync.local`; signed-in → link),
    `/dashboard?connected=mangabaka`.
  - Wired through: landing `mangabakaOn` gate + teal button +
    flash banner, dashboard MangaBaka card, `ALLOWED_PLATFORMS` on
    credentials DELETE + Test (userinfo probe), setup-status triple
    row, `providers.mangabaka` health, Settings label/order,
    env-scan + next.config `CREDENTIAL_KEYS`, doctor optional /
    half-pair / empty lists, both `.env.example` blocks, README
    setup row 8 (Vercel→10), docs key + ROUTES + registration
    tables, feature-audit rows.

### Documented

- **AniDB — not integrated (blocked):** its HTTP API is plain-HTTP
  only (account password sent per request, in the clear), requires a
  registered client, and enforces 1-request-per-2-second flood rules
  that ban by IP — unsafe for shared serverless egress. Revisit only
  if AniDB ships HTTPS + token auth.
- **Anime-Planet — not integrated (blocked):** no official public
  API exists (promised since 2018, still absent as of 2026) and the
  site's terms prohibit programmatic access/scraping.

## [0.0.22] — 2026-12-21

### Added

- **MangaUpdates integration (sign-in + tracker connect)** — the sixth
  platform, and the final tracker with a connect flow: like Kitsu it
  uses the **credential-form** pattern, because the official MU API
  (`api.mangaupdates.com`, OpenAPI 1.0.0) has **no OAuth client
  registration and no consent screen** — `PUT /v1/account/login` mints
  a session JWT from username + password (`context.session_token`),
  sent as `Authorization: Bearer` on `GET /account/profile`.
  - `lib/mangaupdates.ts` — login, profile identity
    (`user_id` + `username`), JWT `exp` parsing for expiry, and the
    mandatory identifying `User-Agent: otaku-sync/1.0 (+repo url)` on
    every request (MU's Acceptable Use Policy throttles/blocks generic
    UAs). **Never calls `POST /account/logout`** — MU has a single
    shared session, so an API logout would kick the member out of their
    browser session; a website-side logout simply invalidates our token
    (the form's disclosure tells users to reconnect).
  - `api/connect/mangaupdates` — mirrors the Kitsu route exactly:
    form-or-JSON, 5 exchanges/min/IP (password oracle), dual-purpose
    contract (signed-out → provision session + auto-link via
    `mangaupdates-<id>@users.otaku-sync.local`; signed-in → link only),
    303 redirects with `?connectError=mangaupdates`, password never
    logged or stored.
  - `components/mangaupdates-connect-form.tsx` — native
    `<details>` + plain form POST (no-JS reveal/submit), orange
    accent, transparency disclosure covering both the password
    exchange and the single-session caveat.
  - Wired through: always-on landing form + flash banner +
    zero-methods copy, dashboard card (MU) rendering the form,
    `ALLOWED_PLATFORMS` on credentials DELETE + Test connection
    (`/account/profile` probe — surfaces a dead shared session),
    setup-status always-ready row, `providers.mangaupdates` on
    `/api/health`, Settings provider label/order, both `.env.example`
    comment blocks (no keys), README setup row 8 (Vercel→9), docs key
    - route + registration tables, feature-audit rows.

## [0.0.21] — 2026-12-21

### Added

- **Shikimori integration (sign-in + tracker connect)** — the fifth
  platform, following the AniList/MAL/Simkl dual-purpose contract
  exactly: one route serves both "connect this tracker" and "sign in
  with Shikimori" (the latter provisions the session and auto-links the
  credential).
  - `lib/shikimori.ts` — OAuth2 **confidential client** on the
    canonical **shikimori.io** host (both `shikimori.io` and
    `shikimori.one` serve the same official guide; every endpoint URL
    in it uses `.io`): authorize `GET /oauth/authorize` with
    `scope=user_rates` + PKCE S256, token `POST /oauth/token` with
    `client_id` + `client_secret` + `code_verifier`, identity
    `GET /api/users/whoami`. **Every request carries the mandatory
    `User-Agent: otaku-sync/1.0`** — Shikimori bans IPs that send
    default or missing UAs.
  - `lib/shikimori-refresh.ts` — read-through accessor mirroring
    `mal-refresh.ts`/`simkl-refresh.ts`: access tokens live **~1 day**
    (`expires_in` 86400), so the refresh pair is rotated with a
    5-minute expiry buffer (a confidential client that gets no answer
    may retry the same refresh within 30 s and receive the same pair
    back, per the official guide).
  - `api/connect/shikimori` + `/callback` — mirrors the Simkl flow:
    15 starts/min and 30 callbacks/min per IP, state + PKCE cookies,
    state/verifier validated before cookie delete (booleans only),
    dual-purpose contract (signed-out → provision session + auto-link
    via `shikimori-<id>@users.otaku-sync.local`; signed-in → link
    only).
  - Wired through: gated landing button (`shikimoriOn` counts toward
    `methodCount`), dashboard card, `ALLOWED_PLATFORMS` on credentials
    DELETE + Test connection (whoami probe that rotates the token
    first), setup checklist row, env-scan keys, doctor
    optional/half-pair/empty lists, `providers.shikimori` on
    `/api/health`, Settings provider label/order, `next.config.ts`
    credential keys, both `.env.example`, README setup row 7, docs key
    - route + registration tables, feature-audit rows.

## [0.0.20] — 2026-12-21

### Added

- **Simkl integration (sign-in + tracker connect)** — the fourth
  platform, and the first standard OAuth consent flow since MAL: Simkl
  **AUTH V2** with mandatory PKCE (S256) + refresh-token rotation,
  chosen over V1 because Simkl retires `/oauth/*` around April 2027 and
  a V1 client_id cannot be upgraded.
  - `lib/simkl.ts` — authorize on **simkl.com**, token exchange on
    **api.simkl.com** (the two-host rule that causes most Simkl
    integration 404s); every API call carries the required
    `client_id`/`app-name`/`app-version` query params + `User-Agent`;
    `exchangeSimklCode` / `refreshSimklToken` / `fetchSimklSelf`
    (`GET /users/settings`).
  - `lib/simkl-refresh.ts` — read-through accessor mirroring
    `mal-refresh.ts`: 7-day access tokens rotate through the 180-day
    sliding refresh token with a 5-minute expiry buffer.
  - `api/connect/simkl` + `/callback` — mirrors the MAL flow exactly:
    15 starts/min and 30 callbacks/min per IP, state + PKCE cookies,
    state/verifier validated before cookie delete (booleans only),
    dual-purpose contract (signed-out → provision session + auto-link
    via `simkl-<id>@users.otaku-sync.local`; signed-in → link only),
    single-use code honored (failures never retry the code).
  - Wired through: landing gated button (`simklOn` counts toward
    `methodCount`), dashboard Simkl card, `ALLOWED_PLATFORMS` on
    credentials DELETE + Test-connection (Simkl self probe), setup
    checklist row, env-scan keys, preflight optional/half-pair lists,
    `providers.simkl` on `/api/health`, Settings provider labels
    (Simkl + Kitsu), both `.env.example`, README setup row 6, docs key
    - route + registration tables.
  - Registration: `simkl.com/settings/developer/` → Create new app →
    client type **Server apps & services**; redirect URI exact-match.

### Changed

- Version → A0.0.20.

## [0.0.19] — 2026-12-21

### Added

- **Kitsu integration (sign-in + tracker connect)** — the third platform,
  and the first one without a browser consent screen: Kitsu's API lists
  Authorization Code as "not yet implemented" and offers only the
  password grant (verified against the live service and maintained client
  libraries). So the flow is a credential form (landing + dashboard card)
  → `POST /api/connect/kitsu` → server-side token exchange at
  `kitsu.io/api/oauth/token` → the password is discarded immediately and
  only tokens are stored through the same unified upsert the OAuth
  callbacks use. Dual-purpose contract kept: signed-out visitors get a
  provisioned session + auto-linked account; signed-in users link.
  - `lib/kitsu.ts` — exchange/self/refresh helpers; explicit non-browser
    User-Agent + kitsu.io default (kitsu.app sits behind Cloudflare
    challenges); optional `KITSU_CLIENT_ID`/`KITSU_CLIENT_SECRET` honored
    when both are set, zero keys required otherwise.
  - `components/kitsu-connect-form.tsx` — plain `<form method="post">`
    (works without JS) with an explicit disclosure line about what
    happens to the password.
  - Wired through: dashboard tracker card + success/error banners,
    landing flash banner, `ALLOWED_PLATFORMS` on credentials DELETE and
    Test-connection (Kitsu self probe), setup checklist row, env-scan
    recognized keys, preflight optional/half-pair warnings,
    `providers.kitsu` on `/api/health`, both `.env.example` templates,
    README setup table, docs key + route tables.
  - Rate-limited 5 exchanges/min/IP (tighter than OAuth starts — this
    endpoint is a direct password oracle); failures flash generic
    `?connectError=kitsu` copy, never provider payloads.

### Changed

- Version → A0.0.19.

## [0.0.18] — 2026-12-21

### Fixed

- **Sign-in no longer dies on `relation "users" does not exist`**
  (user report: Google consent succeeds, then NextAuth shows the bare
  "Server error" screen). Root cause: `schema.prisma` never mapped model
  names to the lowercase tables `@auth/pg-adapter` queries with raw SQL —
  `prisma db push` created `"User"`/`"Account"`/… while the adapter asks
  for `users`/`accounts`/`sessions`/`verification_token`. The schema now
  carries `@@map` for those four plus `tracker_credentials` (raw SQL in
  `lib/trackers.ts` / legacy `schema.sql` uses `username`, so
  `trackerUsername` maps down too), and `updatedAt` gained a DB default so
  the adapter's column-omitting INSERTs satisfy NOT NULL.
- **The failure now diagnoses itself** instead of "check the server logs":
  - `pnpm preflight` probes the database (same `DATABASE_URL` chain as
    `prisma.config.ts`) and fails with _"Auth tables missing … run: pnpm
    db:push"_, including a distinct message when tables exist under
    legacy PascalCase names and must be re-pushed.
  - `/status` and `/api/health` (`authTables` block) report
    missing-table state by name; health stays `null` when the DB is down.
  - Auth.js errors route through a new **`/auth/error` page**
    (`pages: { error }` in `auth.ts`): maps the code to a plain-language
    cause, runs the live table probe, and prints the one-command fix —
    no log digging.

### Changed

- Version → A0.0.18.

## [0.0.17] — 2026-12-21

### Fixed

- **Quoted env values handled everywhere** (user report: _"there are
  quotation marks after the equal sign on all the keys"_): value parsing
  in `next.config.ts`, `lib/env-scan.ts`, and `pnpm preflight` now
  straightens Unicode curly quotes (pasted from docs/chat) and takes the
  content between a leading quote and its match — `KEY="value"` counts
  as set (trailing comments drop away) and `KEY=""` counts as **empty**,
  so a quoted template is never mistaken for a configured key.

### Added

- **Credential sweep** (`lib/env-scan.ts` + preflight): recognized keys
  holding real values in files the app never reads — `mykeys.txt`,
  `notes.json`, backups — are reported by file + key name: _"Values for
  ANILIST_CLIENT_ID found in mykeys.txt — copy them into
  apps/web/.env.local and restart."_ Covers "my keys were in the root of
  the repo, just not in an env file".
- Empty-key messages now name **which file** each blank key is in, and
  the landing panel states the fix outright ("paste real values after
  each `=` — double quotes are fine — and restart").
- Startup warning when env files exist but no sign-in key has a value
  (the unfilled-template state) — names only.

### Changed

- Version → A0.0.17.

## [0.0.16] — 2026-12-21

### Added

- **Env-scan diagnostics for the zero-method state** (`lib/env-scan.ts`):
  the landing notice, `/status`, and `/api/health` now report which .env
  files exist (every `.env*` variant in `apps/web/` and the repo root),
  which provider is half-configured (id set, secret empty), which
  recognized keys are present-but-empty, and near-miss key names to
  rename (`ANILIST_SECRET` → `ANILIST_CLIENT_SECRET`, `NEXTAUTH_SECRET`
  → `AUTH_SECRET`, …). File labels and key NAMES only — never values.
- Health payload gains an `env` block (`files`, `partial`, `emptyKeys`,
  `nearMiss`) so probes can explain a `providers:false` row.

### Fixed

- **Root env discovery widened to every `.env*` file** — `.env`,
  `.env.local`, `.env.development`, `.env.production`, and `*.local`
  variants at the repo root are now merged (previously only `.env` and
  `.env.local`), with tiered precedence so `.local` wins.
- **UTF-8 BOM tolerance** in both env parsers — a BOM pasted by Windows
  editors no longer silently drops the first key.
- AniList/MyAnimeList button and health checks now trim values (a
  whitespace-only secret no longer renders a button that fails).
- `pnpm preflight` discovers env files dynamically (same coverage as the
  app), flags half-configured pairs, near-miss names, and
  present-but-empty keys with the exact file.

### Changed

- Header comments added to the seven code files that lacked them
  (postcss config, three `@repo/ui` components, three sync-core tests).
- Version → A0.0.16.

## [0.0.15] — 2026-12-21

### Fixed

- **Repo-root `.env.local` / `.env` are now read** (`next.config.ts`
  loads them at startup): keys kept at the repository root — a natural
  place to put them, and where this project's own keys lived — were
  silently invisible to Next (only `apps/web/.env*` is auto-loaded),
  producing "No sign-in method is configured yet" despite valid keys.
  Precedence is strict: live env > `apps/web/.env*` (non-empty) > root
  `.env.local` > root `.env`; only key names are ever logged.
- **Google sign-in half-configuration fixed**: the provider, the landing
  button, Setup status, and `/api/health` all go through the new
  `lib/google-keys.ts` — both credential halves are required (an ID
  without a secret used to render a button that 500'd at the callback),
  and the documented `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` aliases are
  now actually read.
- **`pnpm preflight` validates the merged env**: it parses every env
  source the app reads (app-dir first, then repo root) instead of only
  the first file it finds, strips quotes before URL checks, warns once
  when no Google pair is set (either naming), and prints which files it
  validated.

### Added

- Root `.env.example` template (keys may live at the repo root; points
  at the full annotated template in `apps/web/`).
- Landing notice, README, docs guide, and `apps/web/.env.example` now
  document both key locations and the per-key precedence.

### Changed

- Version → A0.0.15.

## [0.0.14] — 2026-12-21

### Added

- **Real sign-in methods in Settings → Account**: the line under the
  display name now lists the providers actually linked to the account
  ("Signed in via AniList", or "Sign-in methods: Google · AniList" when
  several) via `lib/sign-in-methods.ts` — dual-source read (raw
  `accounts` table + Prisma `Account`) that soft-fails to a hidden line
  when the database is unreachable.
- **Session-secret visibility**: a "Session secret (AUTH_SECRET)" row in
  the Setup status checklist (Settings + /status) and an `authSecret`
  enum (`set` / `dev-fallback` / `missing`) in `GET /api/health`, so
  operators can spot MissingSecret-class misconfiguration from a probe —
  never the value itself.
- **Keyless-API notes** in README, the docs guide, and `.env.example`:
  Jikan (jikan.moe) and AniList's GraphQL API are open and keyless —
  there is no API key to obtain, and the app never requires one.

### Fixed

- **Landing setup notice now links its guide**: "Get your API keys" in
  the zero-methods notice is a real link to the README guide (it
  previously referenced a guide that wasn't clickable — the exact dead
  end a fresh clone hits).
- **Synthetic provider emails hidden**: placeholder addresses
  (`…@users.otaku-sync.local`) render as "No email on file" instead of
  being shown as if they were a mailbox.
- **Dashboard header wraps on narrow phones**: the sign-out / avatar /
  Status / Settings group is `flex-wrap` — no horizontal overflow at
  320 px viewports.
- **OAuth callbacks rate-limited**: AniList and MyAnimeList callback
  routes now bound token-exchange attempts to 30/min per IP with a
  `Retry-After` header (the initiation routes were already limited; the
  callbacks were the unbounded half).

### Changed

- Version → A0.0.14. Header comments added to every source file that
  still lacked one (`[...nextauth]`, `/api/auth/session`, MAL connect,
  `mal-refresh`, `trackers/types`, extension popup).

## [0.0.13] — 2026-12-21

### Added

- **Sign in with AniList / MyAnimeList**: the landing page now offers
  "Continue with AniList" and "Continue with MyAnimeList" whenever those
  key pairs are set. The tracker-connect OAuth flows double as sign-in —
  a signed-out browser gets a provisioned local user + database session
  (hand-minted against the Auth.js adapter, `lib/oauth-signin.ts`) and the
  tracker token is stored as that user's credential, so a fresh sign-up
  lands on the dashboard with the tracker already connected. Deployments
  without Google keys are no longer locked out of the app.
- **`pnpm db:push`** root script (alias for the guarded
  `@otaku-sync/db push`) — README instructions now have a one-word command.
- `.env.example` rewritten as a paste-ready guide: Vercel import steps,
  per-key registration URIs, sign-in notes, and a "Vercel must-haves"
  checklist (skip `VERCEL_OIDC_TOKEN` — Vercel injects it).

### Fixed

- **`MissingSecret` in local dev**: `.env.local` files copied from
  `.env.example` often contain `AUTH_SECRET=` (empty string). The old
  `??` fallback treated empty as "set" and passed `secret: ""` to Auth.js,
  which threw `MissingSecret` at `assertConfig` on every request despite
  the dev fallback existing. The resolver now uses truthiness
  (`trim() ||`), so empty/whitespace falls through to the dev secret;
  production still refuses to run without a real value.
- **AniList OAuth had no `state` parameter** (CSRF): a crafted consent
  URL could make a victim's browser store an attacker's AniList token.
  `/api/connect/anilist` now mints a one-time state kept in an httpOnly
  cookie; the callback validates and clears it before any token exchange
  (booleans-only logging, matching the MAL flow).
- **MAL connect wrote Prisma-only** — raw-table-only deployments lost the
  credential. The MAL callback now uses the unified
  `upsertTrackerCredential` (both backends, best-effort).
- **Landing notice no longer reads as an error**: with any sign-in method
  configured the amber box disappears (Google-only hint is muted text);
  the full guidance box appears only when NO keys exist at all.

### Changed

- Setup checklist labels updated to "AniList/MAL sign-in + connect" to
  reflect the keys' double duty (Settings + `/status`).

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
