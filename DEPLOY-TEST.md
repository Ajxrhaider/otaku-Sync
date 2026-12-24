# Otaku Sync — isolated test deployment (AfeesHost cPanel)

**Target:** `https://otaku-test.hizakilabs.com` · **Production** (`otaku.hizakilabs.com`,
Neon production data, existing OAuth registrations, DNS) is **never touched** by anything in
this document.

This guide is written from the **actual code in this repository** (verified facts are marked
✅; anything that depends on your host is marked ❓and listed in
[§10 Unknowns](#10-unknowns--confirm-before-risky-steps)).

---

## 1. What was verified from the code

| Fact                                                                                                                                                                                                                                                                | Evidence                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| ✅ Next.js **16.5.3**, React 19.3.1, App Router; Node engines `>=18` — cPanel's Node **22.24.0** is fine                                                                                                                                                            | `apps/web/package.json`, root `package.json`                          |
| ✅ pnpm is pinned: `packageManager: pnpm@9.0.0`; corepack on Node 22 can enable it                                                                                                                                                                                  | root `package.json`                                                   |
| ✅ Build = `pnpm build` → turbo runs `db:generate` **before** `next build` (`dependsOn: ["^build", "^db:generate"]`)                                                                                                                                                | `turbo.json`                                                          |
| ✅ `next build` now emits a **standalone** server (added in this branch): `apps/web/.next/standalone/apps/web/server.js` — self-contained (pruned `node_modules`, bundled workspace packages, `dir = __dirname`, listens on `PORT`/`HOSTNAME` immediately)          | `next.config.ts` (`output: "standalone"`), the built `server.js`      |
| ✅ Next does **not** copy `.next/static` / `public` into standalone → `deploy/copy-assets.mjs` stages them after every build (without it, all CSS/JS 404)                                                                                                           | `deploy/copy-assets.mjs`                                              |
| ✅ **Passenger startup adapter**: `deploy/passenger.cjs` normalizes `NODE_ENV/PORT/HOSTNAME`, then `require()`s the standalone server                                                                                                                               | `deploy/passenger.cjs` (local run tested — §8)                        |
| ✅ Prisma **7.10.1** with the `prisma-client` generator (TypeScript, **no Rust engine**, `@prisma/adapter-pg` + `pg` over `DATABASE_URL`) — nothing binary to install on the server; schema URL lives in `prisma.config.ts` and reads `DATABASE_URL`                | `packages/db/prisma.config.ts`, `packages/db/src/index.ts`            |
| ✅ **Env pickup at server start**: `next.config.ts` loads `.env*` files from **`apps/web/` and the repo root** (live `process.env` wins). So a server-side `apps/web/.env.production` works and is **git-ignored** (`.env*` ignored, only `.env.example` committed) | `next.config.ts` `loadRootEnv()`, `.gitignore`, `apps/web/.gitignore` |
| ✅ Auth = Auth.js v5 (NextAuth) + `@auth/pg-adapter` (Postgres) + Google provider + hand-rolled AniList/MAL sign-in bridges; **`trustHost: true` added in this branch** so sign-in survives the Cloudflare → Apache → Passenger proxy chain                         | `src/auth.ts`                                                         |
| ✅ Health contract: `GET /api/health` → `{status: "ok"‖"degraded", database: "up"‖"down", authTables: {ok, missing}, version, providers, env}` — **your database-connectivity smoke**                                                                               | `src/app/api/health/route.ts`                                         |
| ✅ Two smoke suites: `pnpm smoke` (routing/auth-guards/CORS, 24 checks) and the new `scripts/smoke-deploy.mjs` (DB up, auth tables, security headers, HSTS, version)                                                                                                | `scripts/smoke.mjs`, `scripts/smoke-deploy.mjs`                       |
| ✅ Security headers on every response (nosniff, DENY, frame-ancestors, HSTS in production builds)                                                                                                                                                                   | `next.config.ts`                                                      |
| ✅ The GitHub repo is **public** → cPanel Git can clone it with no credentials                                                                                                                                                                                      | `gh repo view` → `isPrivate: false`                                   |
| ✅ Git-ignored env files + health endpoint prints **names/booleans only, never values**                                                                                                                                                                             | `.gitignore`, `health/route.ts`                                       |
| ✅ Turbo `build` needs no live database (mock fallback in `@otaku-sync/db`)                                                                                                                                                                                         | `packages/db/src/index.ts`                                            |

---

## 2. Environment variables — inventory (names & purpose only)

**Never paste values into chat, Git, this file, the document root, or any diagnostic output.**
All of these are **server-side** unless marked _public_.

| Name                                                                         | Purpose                                                                                                                                                                                                    | Required?          | Where it's read                    |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------- |
| `DATABASE_URL`                                                               | Postgres connection string — **use the TEST Neon branch/project**                                                                                                                                          | **REQUIRED**       | server (app, Prisma, auth adapter) |
| `AUTH_SECRET`                                                                | Signs session cookies; production refuses to start without it (`openssl rand -base64 32` to generate)                                                                                                      | **REQUIRED**       | server (Auth.js)                   |
| `NEXT_PUBLIC_APP_URL`                                                        | Public origin, e.g. `https://otaku-test.hizakilabs.com` — OAuth redirect base, origin-guard CORS, extension webhooks. **Inlined into the client bundle at build time** → must be set _before_ `pnpm build` | **REQUIRED**       | server **and browser (public)**    |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`                                      | Google sign-in (aliases accepted: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`)                                                                                                                             | optional           | server                             |
| `ANILIST_CLIENT_ID` / `ANILIST_CLIENT_SECRET`                                | AniList OAuth app — sign-in bridge + library import                                                                                                                                                        | optional           | server                             |
| `MAL_CLIENT_ID` / `MAL_CLIENT_SECRET`                                        | MyAnimeList OAuth app — sign-in bridge + library import                                                                                                                                                    | optional           | server                             |
| `MAL_REDIRECT_URI`                                                           | MAL callback URL (byte-exact) — **no code default**; set to `https://otaku-test.hizakilabs.com/api/connect/myanimelist/callback` when enabling MAL                                                         | required _for MAL_ | server                             |
| `SIMKL_CLIENT_ID` / `SIMKL_CLIENT_SECRET` / `SIMKL_REDIRECT_URI`             | Simkl app (redirect has a template in `.env.example`)                                                                                                                                                      | optional           | server                             |
| `SHIKIMORI_CLIENT_ID` / `SHIKIMORI_CLIENT_SECRET` / `SHIKIMORI_REDIRECT_URI` | Shikimori confidential client                                                                                                                                                                              | optional           | server                             |
| `MANGABAKA_CLIENT_ID` / `MANGABAKA_CLIENT_SECRET` / `MANGABAKA_REDIRECT_URI` | MangaBaka web client                                                                                                                                                                                       | optional           | server                             |
| `KITSU_CLIENT_ID` / `KITSU_CLIENT_SECRET`                                    | Kitsu — **works with no keys** (password grant); pairs only honored when both set                                                                                                                          | optional           | server                             |
| `AUTH_URL`                                                                   | Absolute URL override for Auth.js (usually unnecessary — `trustHost: true` handles the proxy)                                                                                                              | optional           | server                             |
| `SMOKE_BASE_URL`                                                             | Which origin the smoke scripts target — operator-side only, never read by the app                                                                                                                          | optional           | scripts                            |

System-set, do not edit: `NODE_ENV`, `PORT`, `HOSTNAME` (adapter/Passenger), `NEXT_RUNTIME`.

### Entering secrets privately (pick one, in this order)

1. **cPanel → Setup Node.js App → your app → "Environment Variables"** section, if your form
   shows it (❓§10). Stored by cPanel outside the document root; survives `git pull`.
2. Otherwise: create **`apps/web/.env.production`** in the checkout
   (`/home/hizakila/otaku-sync-test/apps/web/.env.production`) with cPanel Terminal/`nano`
   or File Manager (❗ _not_ under `/home/hizakila/otaku-test.hizakilabs.com`).
   - ✅ Git-ignored (`.env*` except `.env.example`) — cannot be committed.
   - ✅ Loaded automatically at server start by `next.config.ts` (and by Next's own
     production env loading).
   - The repo's own diagnostics only ever print **key names**, never values.

---

## 3. Test database (isolated Neon)

Preferred: **a Neon branch** inside your existing project (separate endpoint, separate data,
zero impact on production), or a brand-new Neon project `otaku-sync-test`.

1. Neon console → your project → **Branches** → Create branch → e.g. `otaku-test`
   (from production data if you want a copy, or empty if you don't).
2. Copy the **pooled** connection string of the _branch_ endpoint (host looks like
   `ep-<name>-<id>-pooler.…neon.tech`). Put it in the private env location from §2
   (`DATABASE_URL`).
3. **Schema push — test URL only:**

   ```bash
   cd /home/hizakila/otaku-sync-test
   set -a; source apps/web/.env.production; set +a   # loads env into this shell only
   echo "$DATABASE_URL" | grep -q 'neon.tech' && echo "host check: neon.tech ✓" || echo "⚠ NOT neon.tech — STOP"
   pnpm db:push                                      # creates tables in the TEST database
   ```

   - ✅ Guardrail: `pnpm db:push` refuses to run at all without `DATABASE_URL`
     (`scripts/require-db-url.mjs`).
   - ❗ Run this **only** after the host check prints `neon.tech` **and** you recognize the
     endpoint as your _test_ branch. Never run it with the production URL.
   - Nothing in this guide runs automatically against any database: builds and smokes are
     read-only; `db:push` is the single manual schema command, executed by you.

---

## 4. Ordered deployment steps

> Markers: ✅ = verified against this codebase / run locally · ❓ = depends on your cPanel,
> confirm first (§10).

### Phase A — Git checkout (cPanel Git Version Control)

1. ❓ Confirm you have **cPanel Terminal** (or SSH) — the build step needs a shell.
2. cPanel → **Git Version Control** → _Clone a Repository_:
   - Repository URL: `https://github.com/Ajxrhaider/otaku-Sync.git` ✅ (public)
   - Destination / name: `otaku-sync-test` → path **`/home/hizakila/otaku-sync-test`**
     ✅ must be **outside** the doc root `/home/hizakila/otaku-test.hizakilabs.com`
   - Branch: `main`.
3. ✅ Updates flow through this same repo: _Update from Version Control_ (pull) or
   `git pull` in Terminal.

### Phase B — cPanel → Setup Node.js App

_Create Application_ with exactly:

| Field                    | Value                                                      |
| ------------------------ | ---------------------------------------------------------- |
| Application root         | `/home/hizakila/otaku-sync-test`                           |
| Application URL          | `otaku-test.hizakilabs.com`                                |
| Application startup file | `deploy/passenger.cjs` ✅                                  |
| Node.js version          | **22.24.0** (or newest 22.x offered) ✅ engines-compatible |
| Environment variables    | enter §2 values here if the form has the section ❓        |

- ❗ **Do not click "Run NPM Install"** (if present): the app is a **pnpm workspace**
  (`workspace:*` deps) — npm cannot install it. All installing happens in Phase C.
- ❓ If the form shows a **port** for the app, note it — Passenger passes it as `PORT`; the
  adapter defaults to 3000 only if absent (§10).

### Phase C — Build (cPanel Terminal)

```bash
cd /home/hizakila/otaku-sync-test
bash deploy/build.sh
```

✅ What it does (each step verified): pinned pnpm via corepack (npm `-g` fallback) →
`pnpm install --frozen-lockfile` → `pnpm build` (turbo: `db:generate` → `next build`,
standalone) → `node deploy/copy-assets.mjs` (stages `.next/static` + `public`).
Heap is capped at 1536 MB for the 2 GB account limit (override with your own `NODE_OPTIONS`).

### Phase D — Private environment

Enter §2 values (cPanel env UI, or `nano apps/web/.env.production` in Terminal).
Minimum viable app: `DATABASE_URL` (test), `AUTH_SECRET`, `NEXT_PUBLIC_APP_URL`.

### Phase E — Test database schema

Follow §3 (test URL only + host check + `pnpm db:push`).

### Phase F — Start

cPanel → Setup Node.js App → **Restart** (or first Start).
✅ Logs print `[passenger] otaku-sync standalone → port …` — the adapter ran.

### Phase G — TLS + Cloudflare

1. ❓ cPanel → **SSL/TLS → AutoSSL** (or Let's Encrypt) for `otaku-test.hizakilabs.com`;
   confirm the certificate covers the subdomain.
2. Cloudflare DNS: the `otaku-test` record proxied (orange cloud) → A/AAAA of AfeesHost ✅
   (already done on your side).
3. Cloudflare → SSL/TLS → set **Full (strict)** once the origin serves HTTPS; until the
   origin cert exists you may temporarily use **Full**.
4. ✅ `NEXT_PUBLIC_APP_URL` and all callback URIs must be **`https://`** — mixed-scheme
   redirects break OAuth.

### Phase H — Smoke checks (read-only, no real data)

```bash
cd /home/hizakila/otaku-sync-test
SMOKE_BASE_URL=https://otaku-test.hizakilabs.com node scripts/smoke-deploy.mjs
SMOKE_BASE_URL=https://otaku-test.hizakilabs.com node scripts/smoke.mjs
```

✅ First suite asserts: landing200, **`database: "up"`**, **auth tables ok**, release
version, security headers + HSTS, auth endpoints, signed-out redirects, 404.
✅ Second suite (`pnpm smoke` equivalent) asserts the 24 routing/auth-guard/CORS checks.

**Database connectivity verdict:** `/api/health` `database: "up"` proves _your server →
Neon test endpoint_ works (both drivers: `pg` TCP+TLS and the Neon serverless pool). If it
stays `down`, run the §10 outbound-connectivity probe.

### Phase I — Sign-in & simulated sync (manual; no real tracker data)

1. ❗ **OAuth registrations are yours to create** — do _not_ modify production apps.
   Recommended: new _test_ client apps per provider, callbacks (test domain):

   | Provider    | Callback URI                                                                                               |
   | ----------- | ---------------------------------------------------------------------------------------------------------- |
   | Google      | `https://otaku-test.hizakilabs.com/api/auth/callback/google`                                               |
   | AniList     | `https://otaku-test.hizakilabs.com/api/connect/anilist/callback`                                           |
   | MyAnimeList | `https://otaku-test.hizakilabs.com/api/connect/myanimelist/callback` (also set `MAL_REDIRECT_URI` to this) |
   | Simkl       | `https://otaku-test.hizakilabs.com/api/connect/simkl/callback`                                             |
   | Shikimori   | `https://otaku-test.hizakilabs.com/api/connect/shikimori/callback`                                         |
   | MangaBaka   | `https://otaku-test.hizakilabs.com/api/connect/mangabaka/callback`                                         |
   | Kitsu       | `https://otaku-test.hizakilabs.com/api/connect/kitsu/callback`                                             |

   Set the matching `*_CLIENT_ID/_SECRET` (+ `*_REDIRECT_URI`) privately (§2), restart.

2. Sign in on the test domain (Google or an AniList/MAL bridge).
3. **Simulated sync — synthetic data only, test DB only:**
   - Export → **Import file**: import a 2-row CSV you write yourself (invented titles) →
     rows appear under `/library`; re-import → idempotent (no duplicates).
   - `GET /api/sync/queue` (signed in) → `200`, empty queue.
   - ❗ **Do not connect real tracker accounts or press anything that pushes to a
     provider** without explicit approval — that sends real updates.
4. Sign out; confirm `/dashboard` 307s again.

### Phase J — Updating the test app

```bash
cd /home/hizakila/otaku-sync-test
git pull            # or cPanel → Git Version Control → Update
bash deploy/build.sh
# then cPanel → Setup Node.js App → Restart
```

---

## 5. Same-origin / reverse-proxy notes

- ✅ Frontend and API share **one origin**: Next serves `/api/*` natively — no path
  rewriting needed. Cloudflare proxies the whole hostname to Passenger; Passenger talks to
  the app on `127.0.0.1:$PORT`.
- ✅ Security headers (incl. production HSTS) are set by the app itself, independent of
  proxy config.
- ✅ Auth.js: `trustHost: true` added so `X-Forwarded-*` from the proxy chain is trusted
  (otherwise production sign-in dies with `UntrustedHost`).
- CORS for the browser extension (`/api/sync`) accepts the configured
  `NEXT_PUBLIC_APP_URL` origin ✅ — set it to the test origin.

## 6. Safety rails (production stays untouched)

- Production Neon URL is never read by this guide; test uses a separate branch/project.
- `pnpm db:push` requires an explicit `DATABASE_URL` and is a manual step with a host check.
- No deploy step targets `otaku.hizakilabs.com`; DNS/OAuth registrations are only _listed_
  here, never modified.
- Env files are git-ignored; health/diagnostics print names only; nothing under the public
  document root.

## 7. Rollback / teardown

cPanel → Setup Node.js App → **Remove** the app (checklist item in cPanel) and optionally
Git Version Control → remove `otaku-sync-test`. Nothing else to undo — production, Neon,
DNS and OAuth registrations were never touched. The Neon test branch can be deleted from
the Neon console.

## 8. Local verification already performed (this branch)

- `bash deploy/build.sh` ran green end-to-end in the dev sandbox (frozen install → turbo
  build → asset copy).
- `PORT=3100 node deploy/passenger.cjs` served the standalone bundle: `/` 200, security
  headers present, `/api/health` answers (degraded — no DB in sandbox), auth endpoints 200,
  signed-out 307s, static assets 200 (copy step verified).
- `scripts/smoke.mjs` and `scripts/smoke-deploy.mjs` (`ALLOW_DEGRADED=1`) both passed
  against that local server.
- Full gates: format, lint, check-types, web tests, build, doctor.

## 9. Test inventory

| Layer                                       | Command                                                       | Status                                              |
| ------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------- |
| Unit/integration (138+ tests)               | `pnpm --filter web test`                                      | ✅ this branch                                      |
| Types / lint / format                       | `pnpm -w check-types`, `pnpm -w lint`, `pnpm -w format:check` | ✅                                                  |
| Build (standalone)                          | `pnpm -w build`                                               | ✅                                                  |
| Preflight doctor                            | `node scripts/doctor.mjs --ci`                                | ✅                                                  |
| Routing/auth-guard smoke (24 checks)        | `SMOKE_BASE_URL=… node scripts/smoke.mjs`                     | ✅ local standalone                                 |
| Deploy acceptance (DB, headers, TLS, auth)  | `SMOKE_BASE_URL=… node scripts/smoke-deploy.mjs`              | ✅ local (`ALLOW_DEGRADED=1`); run strict on server |
| Sign-in round-trip                          | manual, Phase I                                               | ❓ needs your test OAuth apps                       |
| Simulated sync (synthetic CSV + queue read) | manual, Phase I                                               | ❓ on server after Phase E                          |

## 10. Unknowns — confirm before risky steps

| #   | Unknown                                                                                                                                 | Why it matters                                              | How to confirm                                                                                                                                                                                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | cPanel **Terminal** (or SSH) available?                                                                                                 | Phase C build needs a shell                                 | Look for the Terminal app; try `echo ok`                                                                                                                                                                                                     |
| 2   | Node app form has **Environment Variables** section?                                                                                    | Preferred private env entry (§2.1)                          | Open the form and look                                                                                                                                                                                                                       |
| 3   | ❗ **Don't use "Run NPM Install"**                                                                                                      | npm breaks on `workspace:*`                                 | Confirm button exists but skip it                                                                                                                                                                                                            |
| 4   | Passenger assigns **PORT** to the app                                                                                                   | Adapter defaults 3000 otherwise; a clash would fail startup | Note the port shown in the app form / logs                                                                                                                                                                                                   |
| 5   | **AutoSSL** issues a cert for the addon domain?                                                                                         | OAuth + HSTS require HTTPS                                  | cPanel SSL list after AutoSSL; or use a Cloudflare origin certificate                                                                                                                                                                        |
| 6   | **Outbound** from AfeesHost: TCP 5432 TLS to Neon pooler **and** Neon's WebSocket/HTTP driver (auth.ts uses `@neondatabase/serverless`) | Sign-in and queries fail if blocked                         | `/api/health` shows `database: "up"`; if `down`, run: `node -e "const s=require('net').connect({host:'<your-test-pooler-host>',port:5432},()=>{console.log('tcp ok');s.end()});s.on('error',e=>{console.error(e.message);process.exit(1)})"` |
| 7   | **2 GB memory** during `next build`                                                                                                     | Build could OOM                                             | `deploy/build.sh` caps heap at 1536 MB; if it still OOMs, report back — options: raise limit with host, or prebuild artifacts (decision needed)                                                                                              |
| 8   | Startup file with a **subdirectory path** (`deploy/passenger.cjs`) accepted by PassengerAppStartupFile                                  | App won't boot otherwise                                    | First Start; if it fails, we flatten the adapter to app root (one-line change)                                                                                                                                                               |
| 9   | Cloudflare **SSL mode** currently                                                                                                       | Strict needs origin cert                                    | Dashboard → SSL/TLS                                                                                                                                                                                                                          |

**I will not run anything against your server, database, OAuth apps, DNS or production
domain. Everything server-side is executed by you, in the order above.**

---

_Branch: `arena/b6370e3b-otaku-sync` · guide version: A0.0.50 · see CHANGELOG._
