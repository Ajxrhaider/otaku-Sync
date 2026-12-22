# Otaku Sync

Cross-platform anime &amp; manga progress synchronization: connect **ten
tracking services** (AniList, MyAnimeList, Kitsu, Shikimori, Simkl,
MangaUpdates, AniDB, Anime-Planet, MangaBaka, Anime-Oshi) to one dashboard,
with offline-first mobile/desktop clients that reconcile by timestamp.

## Monorepo layout

| Path                                                                  | What it is                                                                    |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `apps/web`                                                            | Next.js 16 app — dashboard, OAuth connect flows, sync API                     |
| `apps/docs`                                                           | Documentation site (this repo's docs app, port 3001)                          |
| `apps/extension`                                                      | Plasmo browser-extension scaffold (DOM/cookie trackers)                       |
| `packages/sync-core`                                                  | Shared domain core: types, conflict resolution, zod schemas, adapter registry |
| `packages/db`                                                         | Prisma 7 schema + generated client (`prisma-client` generator)                |
| `packages/ui`, `packages/eslint-config`, `packages/typescript-config` | Shared tooling                                                                |

## Quickstart

```sh
pnpm install
cp apps/web/.env.example apps/web/.env.local   # fill in real values
pnpm preflight                                # preflight: env, generated client, Node
pnpm dev                                       # web :3000, docs :3001
```

## Commands

```sh
pnpm dev            # web :3000 + docs :3001 (stable core — extension excluded)
pnpm dev:ext        # browser-extension watcher only (Plasmo)
pnpm dev:all        # everything, including the extension watcher
pnpm build          # production build (runs ^db:generate first)
pnpm check-types    # tsc across every workspace
pnpm test           # node:test suites (sync-core: 23 specs)
pnpm lint           # eslint across the monorepo
pnpm db:generate    # regenerate the Prisma client
pnpm preflight      # environment/config preflight (--fix auto-repairs)
pnpm verify         # full local gate: format + preflight + types + lint + test + build
pnpm smoke          # HTTP smoke test (start `pnpm dev` first)
pnpm format         # prettier --write
```

## Get your API keys

Register on these sites, then paste the values into
`apps/web/.env.local` (local, preferred) **or** a `.env.local` at the
repo root (both are read since A0.0.15 — `apps/web` wins per key), **and**
Vercel → Project → Settings → Environment Variables (production). Nothing
else stores secrets. `pnpm preflight` validates the merged view and
prints which files it read.

> **No API key exists for Jikan or AniList's GraphQL API** — both are
> open and keyless (jikan.moe needs no registration at all). Nothing in
> this repo asks for a Jikan key; every key below is optional, and you
> only need **one** sign-in method (AniList is the easiest) to use the
> app.

| #   | Service                              | Where to register                                                                                                                                                                                  | What to create                                                                                              | Values you get → env keys                                                                              |
| --- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1   | **Google** (sign-in)                 | <https://console.cloud.google.com> → APIs & Services → Credentials                                                                                                                                 | OAuth client ID → **Web application**; Authorized redirect URI: `https://<origin>/api/auth/callback/google` | `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`                                                                 |
| 2   | **Postgres** (your data)             | <https://console.neon.tech> → Connection Details → pooled URI (or Supabase: project → Connect → Connection string)                                                                                 | A database; copy the **Connection URI**                                                                     | `DATABASE_URL`                                                                                         |
| 3   | **AniList** (sign-in + tracker)      | <https://anilist.co/settings/developer> → “Create New Application” (the old `/api/v2/apps` URL 404s; one redirect URL per app)                                                                     | An application; redirect URL: `https://<origin>/api/connect/anilist/callback`                               | `ANILIST_CLIENT_ID`, `ANILIST_CLIENT_SECRET`                                                           |
| 4   | **MyAnimeList** (sign-in + tracker)  | <https://myanimelist.net/apiconfig>                                                                                                                                                                | A new OAuth client; redirect URL: `https://<origin>/api/connect/myanimelist/callback`                       | `MAL_CLIENT_ID`, `MAL_CLIENT_SECRET`, `MAL_REDIRECT_URI` (same URL)                                    |
| 5   | **Kitsu** (sign-in + tracker)        | **Nothing to register** — Kitsu has no browser authorization flow, so the app uses its documented password grant (credentials are exchanged server-side for a token; the password is never stored) | —                                                                                                           | **None needed** (optional: `KITSU_CLIENT_ID`, `KITSU_CLIENT_SECRET`)                                   |
| 6   | **Simkl** (sign-in + tracker)        | <https://simkl.com/settings/developer/> → **Create new app** (free, no approval; pick client type **Server apps & services** — the choice is permanent)                                            | Redirect URI exactly `https://<origin>/api/connect/simkl/callback` (byte-for-byte match; V2 PKCE flow)      | `SIMKL_CLIENT_ID`, `SIMKL_CLIENT_SECRET`, `SIMKL_REDIRECT_URI` (same URL)                              |
| 7   | **Shikimori** (sign-in + tracker)    | <https://shikimori.io/oauth/applications> → **New application** (free, confidential client; host `shikimori.io` is canonical)                                                                      | Redirect URI exactly `https://<origin>/api/connect/shikimori/callback` (byte-for-byte; scope `user_rates`)  | `SHIKIMORI_CLIENT_ID`, `SHIKIMORI_CLIENT_SECRET`, `SHIKIMORI_REDIRECT_URI` (same URL)                  |
| 8   | **MangaBaka** (sign-in + tracker)    | <https://mangabaka.org/my/apps/new> → **New application** (free; Type **Web** so it keeps the secret)                                                                                              | Redirect URL exactly `https://<origin>/api/connect/mangabaka/callback`                                      | `MANGABAKA_CLIENT_ID`, `MANGABAKA_CLIENT_SECRET`, `MANGABAKA_REDIRECT_URI` (same URL)                  |
| 9   | **AnimeOshi** (sign-in + tracker)    | **No self-serve portal** — request a client_id from the AnimeOshi team (their support contact is on animeoshi.com) with your redirect URL registered                                               | Redirect URL exactly `https://<origin>/api/connect/animeoshi/callback`                                      | `ANIMEOSHI_CLIENT_ID`, `ANIMEOSHI_REDIRECT_URI` (same URL; public client — no secret)                  |
| 10  | **MangaUpdates** (sign-in + tracker) | **Nothing to register** — the MU API has no OAuth client; the form exchanges your username+password server-side for a session token (password never stored; shares your MU website session)        | —                                                                                                           | **None needed**                                                                                        |
| 11  | **Vercel** (hosting)                 | <https://vercel.com> → New Project → import this repo                                                                                                                                              | Two projects: root `apps/web`, root `apps/docs`                                                             | Paste ALL keys above + `AUTH_SECRET` + `NEXT_PUBLIC_APP_URL`/`AUTH_URL` = `https://osw.hizakilabs.com` |

> **Not integrated (yet):** **AniDB** and **Anime-Planet**. AniDB's API
> is plain-HTTP only with the account password sent per request and
> 1-request-per-2s flood rules that ban by IP — unsafe for a shared
> server-side deployment. Anime-Planet has no official public API and
> its terms prohibit scraping. Both are on the roadmap only if their
> APIs change (AniDB HTTPS/tokens, an official Anime-Planet API).

Where `<origin>` is `http://localhost:3000` locally and
`https://osw.hizakilabs.com` in production. Generate the session secret
once with `openssl rand -base64 32` → `AUTH_SECRET`.

```sh
cp apps/web/.env.example apps/web/.env.local   # then paste the values
pnpm preflight                                 # validates everything
pnpm db:push                                   # once: creates auth tables
pnpm dev                                       # http://localhost:3000
```

Settings → **Setup status** shows which keys are live. AniList/MAL keys
double as sign-in: the landing page shows **Continue with AniList /
MyAnimeList** (no Google keys needed), and a sign-in auto-connects that
tracker. Google sign-in appears only when its keys are set. **Kitsu** and
**MangaUpdates** need no keys at all — their forms are always on the
landing page.

## Environment

Copy `apps/web/.env.example` → `apps/web/.env.local`. Required:
`AUTH_SECRET`, `DATABASE_URL`, `NEXT_PUBLIC_APP_URL` (+ `AUTH_URL` on
Vercel). OAuth keys (Google, AniList, MAL) are optional — the matching
connect flows report 503 until they're set, and Settings → Setup status
lists what's missing. See the docs app (`pnpm dev` → `localhost:3001`)
for the full reference.

## Architecture notes

- **Prisma 7** — generator `prisma-client` emits TypeScript into
  `packages/db/src/generated/prisma` (gitignored, regenerated by
  `pnpm db:generate`, which turbo runs automatically before dev/build).
  Keep `prisma` / `@prisma/client` pinned to **7.x**; npm `latest` can point
  at an 8.x RC. Docs: <https://prisma.io/orm/v7>.
- **Conflict resolution** — `packages/sync-core` implements per-field,
  timestamp-driven merges: a chapter update queued offline on mobile and a
  later episode update from desktop both survive reconciliation.
- **OAuth redirects use plain `<a>`** (never `next/link`) because those
  routes leave the origin — the Next router's RSC payload fetch would fail
  and log warnings.
- **Health** — `GET /api/health` returns `{ status: ok|degraded, database }`
  for uptime probes; it never exposes internals.
- **Errors** — details are logged server-side; clients receive generic
  messages (no `error.message` passthrough).
- **Design system** — primary `#6366f1 / #4f46e5` (indigo), accent
  `#10b981` (emerald), Space Grotesk headings, Inter body, dark-first UI,
  responsive from 390 px phones to desktop.

## Deployment (Vercel, free tier)

1. Import the repo; set the environment variables above in project settings
   (turbo's `globalEnv` passes them into build tasks).
2. Build command: `pnpm build` — `db:generate` runs automatically.
3. After schema changes only: run `pnpm db:push` locally against the
   production `DATABASE_URL`.

## Troubleshooting

**`pnpm: 1: This: not found` (exit 127) inside turbo tasks** — your
standalone pnpm shim is corrupted (its store link points at a missing
binary). Fix:

```sh
rm -rf ~/.local/share/pnpm/bin/pnpm ~/.local/share/pnpm/store/v11/links/@pnpm
curl -fsSL https://get.pnpm.io/install.sh | sh -
# or, without the standalone installer:
#   corepack enable && corepack prepare pnpm@9.0.0 --activate
pnpm install && pnpm preflight
```

`pnpm preflight` detects this exact failure and prints the fix.

**`NEXT_PUBLIC_APP_URL is not a valid absolute URL`** — the value in
`apps/web/.env.local` must include the scheme. Preflight prints the
offending value it found:

```sh
grep NEXT_PUBLIC_APP_URL apps/web/.env.local
# local:  NEXT_PUBLIC_APP_URL=http://localhost:3000
# prod:   NEXT_PUBLIC_APP_URL=https://osw.hizakilabs.com
```

**`Prisma client not generated`** — the generated client is gitignored
and must exist before dev/build. Run `pnpm db:generate`, or auto-repair
both this and a missing `.env.local` with:

```sh
pnpm preflight --fix
```

**Sign-in → "Server error — There is a problem with the server
configuration"** (terminal shows `[auth][cause]: error: relation "users"
does not exist`) — the database exists (the URL works) but the schema was
never pushed. One-time fix from the repo root:

```sh
pnpm db:push     # creates users/accounts/sessions/verification_token
pnpm dev         # restart, then sign in again
```

`pnpm preflight` now probes the database itself and fails with this same
guidance before you ever reach the sign-in button; `/status` and
`/auth/error` show the missing tables by name. (If preflight says the
tables exist under legacy names like `"User"`, re-running `pnpm db:push`
renames them to the lowercase tables the adapter queries.)

**Build fails fetching Google Fonts** — it shouldn't anymore: fonts are
self-hosted via `@fontsource-variable/*` (no `fonts.googleapis.com` access
needed at build time).

**`MissingSecret` / redirect loops** — set `AUTH_SECRET`
(`openssl rand -base64 32`) in `apps/web/.env.local`, then restart.
(Local dev runs without it via a dev-only fallback — an empty
`AUTH_SECRET=` line is fine too; production always requires the real
value.)

**"No sign-in method is configured yet" although the keys exist** —
work through this checklist (the landing page's **Env scan** panel shows
the answers live):

1. **Restart the dev server** after editing any env file — values are
   read at startup, not on every request.
2. **File location**: keys may live in `apps/web/.env.local` _or_ in the
   repo root (`.env`, `.env.local`, `.env.development`, … — every
   `.env*` variant is merged, `apps/web` wins per key). The scan panel
   lists exactly which files were found.
3. **Both halves are required** — e.g. `ANILIST_CLIENT_ID` _and_
   `ANILIST_CLIENT_SECRET`; a half pair shows up as "… is set but … is
   missing or empty" in the panel and as a preflight warning.
4. **Variable names matter** — `ANILIST_SECRET` is not read; use
   `ANILIST_CLIENT_SECRET`. Near-miss names are called out with the
   rename (`NEXTAUTH_SECRET` → `AUTH_SECRET`, …).
5. **Quotes are fine** — `ANILIST_CLIENT_ID="…"` works (straight quotes
   and pasted curly “…” quotes both), but `KEY=""` counts as **empty**:
   the panel flags quoted-blank keys as "present but empty" with the
   file they sit in.
6. **Keys in some other file?** — if your values live in `mykeys.txt`,
   `notes.json`, or a backup instead of an env file, the scan reports
   it: "Values for `ANILIST_CLIENT_ID` found in `mykeys.txt`" — copy
   them into `apps/web/.env.local` and restart.
7. Run `pnpm preflight` — it validates the merged view and reports
   empty keys, half pairs, wrong names, and stray key files with the
   file to fix.

**`The datasource.url property is required in your Prisma config
file`** — `DATABASE_URL` is unset (or empty) when `prisma db push` runs.
The `push` script now guards this with `scripts/require-db-url.mjs` and
prints exactly where to paste the value (`.env.local` → Neon/Supabase
connection string); `pnpm preflight` lists it too.

## Methodologies

Guard scripts, narrow CI philosophy, changelog-per-PR discipline, and the
dated feature-audit table are adopted from
[voix-erp](https://github.com/Ajxrhaider/voix-erp). Contract Clear AI's
methodologies could not be incorporated — the repository is not reachable
from here (private or renamed); see `docs/feature-audit.md` for status.

## License

See [LICENSE.md](LICENSE.md).
