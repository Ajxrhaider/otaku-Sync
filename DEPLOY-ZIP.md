# DEPLOY-ZIP.md — cPanel File Manager (ZIP) deployment for `otaku-test.hizakilabs.com`

The **no-SSH / no-Terminal** path: everything is prepared on a machine with
the repo (or by this chat), uploaded as one ZIP through cPanel File Manager,
and served by cPanel's _Setup Node.js App_ (Passenger). Production
(`otaku.hizakilabs.com`, its Neon database, its OAuth registrations, DNS)
is **never touched** by anything in this guide.

> Complements `DEPLOY-TEST.md` (the SSH/git path). Whenever a phase here
> references env var names, OAuth callbacks or the smoke suites, the
> detail tables live in `DEPLOY-TEST.md` — same names, same values, same
> rules (never paste credentials into chat, Git, diagnostics, or the doc
> root).

## Z0. What the package is (and what it deliberately is not)

Built by `node deploy/package-zip.mjs` after `bash deploy/build.sh`
(run on any machine with the repo). Output: `.deploy-package/otaku-sync-test.zip`.

| In the package                                                                                   | Not in the package                                         |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| standalone server bundle (`apps/web/.next/standalone/…`, incl. pruned production `node_modules`) | credentials / `.env*` files (verified absent at packaging) |
| `.next/static` + `public/` (pre-staged — Next does **not** copy these itself)                    | git history / dev tooling / build scripts                  |
| `deploy/passenger.cjs` (startup adapter)                                                         | any build step — the host runs no install, no compile      |
| minimal root `package.json` (zero deps; an accidental _Run NPM Install_ is a no-op)              | a database — the test DB is a Neon branch you create (Z5)  |
| `DEPLOY-ZIP.md` (this guide)                                                                     |                                                            |

Packaging detail that matters: the standalone tree's `node_modules` uses
pnpm's symlink layout, and Next emits some of those links **absolute**
(into the machine that built them) — the packager rewrites every link to
a relative, intra-tree path and stores symlinks as symlinks (`zip -y`).
That is what makes the ZIP portable at all, and why the ZIP must be
**extracted on the Linux host** (cPanel Extract), never re-zipped or
extracted-and-re-zipped on Windows. The packager refuses to ship a
package with dangling or escaping links.

## Z1. Host-compatibility — what is verified vs. what still needs the host

**Verified at the binary level (this chat, on the built package):**

- The bundle contains exactly **2 native binaries**, both sharp image-optimizer
  variants (`@img/sharp-linux-x64`, `@img/sharp-linuxmusl-x64`). `objdump`
  shows the glibc variant needs **GLIBC ≤ 2.17** — i.e. it loads on every
  standard cPanel host OS (CentOS 7, CloudLinux, AlmaLinux 8/9, Rocky). The
  musl variant is inert on glibc hosts.
- Prisma 7 (`prisma-client` generator) is **pure TypeScript** — no query
  engine binary at runtime. `pg` + `@neondatabase/serverless` are pure JS.
- Conclusion: **the package is binary-portable to any x86-64 Linux with
  glibc ≥ 2.17 that can run Node 22** — Node itself is the host's 22.24.0,
  so "runs Node 22" is already given.
- The package was **boot-tested end-to-end after a round-trip through the
  actual ZIP** (extract → `node deploy/passenger.cjs`): landing 200,
  static assets 200, `/api/health` answers (degraded without a DB, as
  designed), `/api/auth/providers` 200 with a dummy `AUTH_SECRET`.

**Still unverifiable from here — each only proves itself on the host (Z3–Z6):**

1. _Passenger accepts `deploy/passenger.cjs` as the startup file_ — cPanel
   usually does; if the form rejects a subdirectory, copy
   `deploy/passenger.cjs` to the package root via File Manager and change
   its `require("../apps/web/...")` to `require("./apps/web/...")` (one
   line, File Manager's editor), then point the startup file at the copy.
2. _Environment variables UI exists_ — if not, use the Z4 fallback
   (File Manager-created `apps/web/.env.production`).
3. _AfeesHost egress to Neon_ (TCP 5432 TLS **and** the WebSocket driver) —
   verdict is purely `/api/health` → `database:"up"` after Z6.
4. _File Manager upload size cap_ — the ZIP is tens of MB; if the upload
   refuses, tell me the exact error and I'll split or compress further.
5. _AutoSSL on the addon domain / Cloudflare SSL mode_ — unchanged from
   `DEPLOY-TEST.md` Phase G.

**This guide therefore never claims "deployment works" — it claims the
package is complete and binary-compatible, and gives the ordered steps
whose outcomes are the real verification.**

## Z2. Build & obtain the ZIP

- I can produce it on request (it lands in this chat's workspace as
  `otaku-sync-test.zip`, not in Git). Or build it yourself on any machine
  with the repo: `bash deploy/build.sh && node deploy/package-zip.mjs`.
- Note the printed sha256 — compare after upload if you want.

## Z3. Upload & extract (File Manager)

1. cPanel → File Manager → navigate to `/home/hizakila/` (the **parent** of
   the doc root — the checkout must live **outside**
   `otaku-test.hizakilabs.com/`).
2. Upload `otaku-sync-test.zip`.
3. Right-click → **Extract**. You get `/home/hizakila/otaku-sync-test/`
   containing `deploy/`, `apps/`, `package.json`, `DEPLOY-ZIP.md`.
4. Optional tidy: delete the uploaded ZIP after extraction.

## Z4. Private environment variables (no SSH)

Names and purposes are in `DEPLOY-TEST.md` (inventory table); values are
typed by you, never pasted in chat. Two accepted mechanisms:

- **Preferred:** cPanel → Setup Node.js App → _Environment variables_ —
  add at minimum `DATABASE_URL` (test branch, Z5), `AUTH_SECRET`,
  `NEXT_PUBLIC_APP_URL=https://otaku-test.hizakilabs.com` (**before** the
  first boot — it is inlined at build time and read at boot).
- **Fallback (no UI):** File Manager → inside
  `otaku-sync-test/apps/web/` create `.env.production` with the same
  three names. It sits outside the doc root, is loaded by the server at
  boot, and is never committed.

## Z5. Isolated test database (no credentials in chat)

1. Neon console → your project → **Branches** → create `otaku-test`
   (isolated copy-on-write branch; production data stays untouched).
2. Copy the branch's **pooled** connection string into `DATABASE_URL`
   (Z4) yourself.
3. **Schema push happens from YOUR machine, not the host** (no SSH there):
   locally, `set -a; source <your-env>; set +a` with `DATABASE_URL` set to
   the _branch_ string, verify `echo "$DATABASE_URL" | grep -q neon.tech`
   (host check from `DEPLOY-TEST.md`), then `pnpm db:push`. The host
   itself never needs to run migrations.

## Z6. Create the Node app & boot (the real verification)

cPanel → Setup Node.js App:

| Field            | Value                                                        |
| ---------------- | ------------------------------------------------------------ |
| Application root | `otaku-sync-test`                                            |
| Application URL  | `otaku-test.hizakilabs.com`                                  |
| Node.js version  | 22.24.0                                                      |
| Startup file     | `deploy/passenger.cjs`                                       |
| Run NPM Install  | **do not click** (zero deps anyway — harmless but pointless) |

Click **Start**. Then, in order:

1. `https://otaku-test.hizakilabs.com/api/health` —
   `database:"up"` ⇒ Neon egress **verified**; `status:"degraded"` with
   `database:"down"` ⇒ egress blocked → send me the JSON (names only, no
   values) and we route via a pooler/proxy alternative.
2. Landing page renders with CSS ⇒ static assets staged correctly.
3. If the app won't boot: Setup Node.js App shows the stderr log — match
   it against the failure-signature table below before changing anything.

| Log signature                       | Meaning                          | Action                                           |
| ----------------------------------- | -------------------------------- | ------------------------------------------------ |
| `Cannot find module …/server.js`    | startup file path wrong          | fix startup file path (or root copy trick, Z1.1) |
| `MissingSecret` / AUTH error        | `AUTH_SECRET` not seen           | re-check Z4 mechanism used                       |
| `getaddrinfo … ENOTFOUND/EAI_AGAIN` | DNS from host to Neon            | retry; then report (host-side DNS issue)         |
| nothing in log, 500 page            | Passenger didn't run the adapter | re-check Application root matches Z6 exactly     |

## Z7. OAuth + smokes (same as the SSH path)

- Callbacks: `DEPLOY-TEST.md` Phase I table, test-domain values, **separate
  test OAuth applications** — production registrations untouched.
- Smokes, from your machine:
  `SMOKE_BASE_URL=https://otaku-test.hizakilabs.com node scripts/smoke-deploy.mjs`
  then `node scripts/smoke.mjs` — paste me the outputs, not credentials.

## Rollback / teardown

Delete the Node app (Setup Node.js App → **Destroy**) and the extracted
folder in File Manager. Nothing else remembers this deployment; the
production domain, Neon production branch and OAuth registrations were
never touched.
