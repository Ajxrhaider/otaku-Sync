// apps/web/next.config.ts
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// ── Env pickup: app dir + repo root ────────────────────────────────────
// Next.js only auto-loads apps/web/.env* — a keys file at the REPO ROOT
// (where many people — including this project's own setups — naturally
// put theirs) was silently invisible, producing "No sign-in method is
// configured yet" despite perfectly valid keys. Merge root env files into
// process.env HERE (config load runs at server startup, before any
// request), with strict precedence:
//
//   live process.env  >  apps/web/.env* (any non-empty value)
//                     >  root .env.local family  >  root .env family
//
// Discovery covers EVERY .env* file in both directories (.env,
// .env.local, .env.development, .env.production, .*.local variants —
// templates ending in "example" excluded). Root files are applied in
// tiers so .local variants win: base → non-local variants → local
// variants. Values are quote-robust: a UTF-8 BOM never breaks the first
// key, Unicode curly quotes (pasted from docs/chat) are straightened,
// and KEY="value" keeps the content between the quotes (KEY="" counts
// as EMPTY so a template is never mistaken for a configured key).
// Only key NAMES are ever logged — never values.
const APP_DIR = import.meta.dirname;
const REPO_ROOT = path.join(APP_DIR, "../..");

/**
 * Normalize one env value: strip a leading UTF-8 BOM (handled at file
 * level too), straighten curly quotes, and — when the trimmed value
 * STARTS with a quote — keep only the content up to its matching close
 * quote (trailing comments after the closing quote drop away).
 */
function stripValue(raw: string): string {
  let v = raw.trim();
  v = v.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
  const q = v[0];
  if (q === '"' || q === "'") {
    const end = v.indexOf(q, 1);
    v = end === -1 ? v.slice(1) : v.slice(1, end);
  }
  return v.trim();
}

/** Parse one env file into a KEY → value map (comments/blank lines skipped). */
function parseEnvFile(filePath: string): Map<string, string> {
  const out = new Map<string, string>();
  try {
    // Strip a UTF-8 BOM (Windows editors add it) so the first key parses.
    const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    for (const line of raw.split("\n")) {
      const m = line.match(
        /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/,
      );
      if (!m) continue; // comment or malformed line
      out.set(m[1], stripValue(m[2]));
    }
  } catch {
    // Unreadable file — treated as absent (parse fails soft).
  }
  return out;
}

/** Every .env* file in a directory except templates, sorted by tier. */
function envFilesIn(dir: string): string[] {
  let entries: string[] = [];
  try {
    entries = readdirSync(dir).filter(
      (entry) => entry.startsWith(".env") && !entry.includes("example"),
    );
  } catch {
    return [];
  }
  // Tier 0: ".env" itself. Tier 1: other variants (.env.development…).
  // Tier 2: local variants (.env.local, .env.development.local…) —
  // applied last so they win over their non-local counterparts.
  const tier = (name: string): number =>
    name === ".env" ? 0 : name.includes(".local") ? 2 : 1;
  return entries.sort((a, b) => tier(a) - tier(b) || a.localeCompare(b));
}

// Sign-in credential keys — used ONLY for the "files exist but nothing
// is filled in" startup warning (names never values are printed).
// Sign-in credential keys that silence the "unfilled templates" warning
// below. MUST stay in sync with lib/env-scan.ts CREDENTIAL_KEYS — this
// list drifted once already (missing KITSU_* and SIMKL_*), which made a
// Simkl-only deployment warn "no sign-in key has a value" while its
// keys were set.
const CREDENTIAL_KEYS = [
  "ANILIST_CLIENT_ID",
  "ANILIST_CLIENT_SECRET",
  "MAL_CLIENT_ID",
  "MAL_CLIENT_SECRET",
  "AUTH_GOOGLE_ID",
  "AUTH_GOOGLE_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "KITSU_CLIENT_ID",
  "KITSU_CLIENT_SECRET",
  "SIMKL_CLIENT_ID",
  "SIMKL_CLIENT_SECRET",
  "SHIKIMORI_CLIENT_ID",
  "SHIKIMORI_CLIENT_SECRET",
  "MANGABAKA_CLIENT_ID",
  "MANGABAKA_CLIENT_SECRET",
];

function loadRootEnv(): void {
  // 1) Keys already provided NON-EMPTY by the app dir's own env files win.
  const appFiles = envFilesIn(APP_DIR);
  const appProvided = new Set<string>();
  for (const entry of appFiles) {
    for (const [key, value] of parseEnvFile(path.join(APP_DIR, entry))) {
      if (value !== "") appProvided.add(key);
    }
  }

  // 2) Merge root files in tier order (base first, .local variants last).
  const merged = new Map<string, string>();
  const rootFiles = envFilesIn(REPO_ROOT);
  for (const name of rootFiles) {
    for (const [key, value] of parseEnvFile(path.join(REPO_ROOT, name))) {
      merged.set(key, value);
    }
  }

  // 3) Fill only gaps: skip app-provided keys and live process.env values.
  const applied: string[] = [];
  for (const [key, value] of merged) {
    if (value === "" || appProvided.has(key)) continue;
    if (process.env[key] === undefined) {
      process.env[key] = value;
      applied.push(key);
    }
  }

  // Names only — safe for logs. Two signals: files discovered (so an
  // operator knows the root scan ran at all) and keys actually merged.
  if (rootFiles.length > 0 || applied.length > 0) {
    console.log(
      `[env] repo-root scan: files [${rootFiles.join(", ") || "none"}]` +
        (applied.length > 0
          ? ` — merged ${applied.length} key(s) → ${applied.join(", ")}`
          : applied.length === 0 && rootFiles.length > 0
            ? " — 0 new keys (all empty or already provided by apps/web)"
            : ""),
    );
  }

  // 4) "Templates exist but nothing is filled in" warning — the exact
  // state behind 'No sign-in method is configured yet' with env files
  // present (seen live: both .env.local files held only blank keys).
  // Fires once at startup; the landing-page Env scan panel carries the
  // same diagnosis per request.
  const envFilesExist = appFiles.length > 0 || rootFiles.length > 0;
  const anyCredential = CREDENTIAL_KEYS.some(
    (key) => (process.env[key] ?? "").trim() !== "",
  );
  if (envFilesExist && !anyCredential) {
    console.warn(
      `[env] warning: env files exist ([${[...appFiles.map((f) => `apps/web/${f}`), ...rootFiles].join(", ")}]) ` +
        "but no sign-in key has a value — they look like unfilled templates. " +
        "Paste real values after each = (double quotes are fine) and restart.",
    );
  }
}

loadRootEnv();

// ── Security headers (applied to every response) ──────────────────────
// The app handles OAuth sessions and tracker credentials, so the usual
// browser hardening belongs here rather than at the mercy of a hosting
// provider's defaults:
//
//   nosniff                 — kills MIME-sniffing of JSON/HTML responses
//   X-Frame-Options: DENY   — clickjacking (legacy clients); pairs with
//                             CSP frame-ancestors below
//   frame-ancestors 'none'  — clickjacking for modern browsers; safe for
//                             this app because nothing frames it and all
//                             OAuth flows are top-level redirects
//   base-uri 'self'         — blocks <base> tag injection that would
//                             rewrite every relative URL on the page
//   form-action 'self'      — sign-in/forms can only POST same-origin
//   Referrer-Policy         — origin-only cross-site (no path leakage
//                             to third parties like lh3.googleusercontent)
//   Permissions-Policy      — camera/mic/geolocation/payment/usb/topics
//                             all off: no page in this app uses them
//   COOP same-origin        — isolates the browsing context group; this
//                             app never opens popups, so nothing breaks
//
// Deliberately NOT set (documented so nobody "fixes" the omission):
//   • script/style CSP directives — Next + Turbopack need inline styles
//     and dev-time eval; a half-strict CSP that breaks rendering teaches
//     operators to disable CSP entirely. Revisit with nonces/hashes if a
//     full CSP becomes maintainable.
//   • Cross-Origin-Resource-Policy — the browser-extension webhook
//     (/api/sync) fetches this origin cross-origin; same-origin CORP
//     would silently break the product's core integration.
//   • HSTS is added only for production builds (below) so plain-HTTP
//     local dev never pins a scheme browsers cannot undo.
const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

// Production-only HSTS: `next dev` never sends it (a dev origin must not
// be pinned to HTTPS), while `next build`/`next start` and the Vercel
// deployment do. includeSubDomains is safe here — the app is served from
// a single apex/host with no HTTP-only subdomains.
if (process.env.NODE_ENV === "production") {
  SECURITY_HEADERS["Strict-Transport-Security"] =
    "max-age=63072000; includeSubDomains";
}

const nextConfig: NextConfig = {
  // Don't advertise the framework in the X-Powered-By header (minor
  // fingerprinting surface — off by default in production hardening).
  poweredByHeader: false,
  // Self-hosted deploys (cPanel + Passenger, deploy/passenger.cjs):
  // `next build` additionally emits a self-contained server under
  // .next/standalone/ — pruned node_modules, workspace packages
  // bundled, static assets copied — which the adapter starts with one
  // `require`. `next dev` / `next start` are unaffected (the flag only
  // adds build output).
  output: "standalone",
  // Explicit Turborepo-aware root: without it Next infers the workspace root
  // from the app directory and can fail to resolve `next/package.json` (seen
  // as "Next.js inferred your workspace root, but it may not be correct").
  // The repo root also lets Turbopack resolve the workspace packages.
  turbopack: {
    root: path.join(import.meta.dirname, "../.."),
  },
  // Workspace packages ship raw TypeScript (their entry points are
  // src/index.ts files with the Prisma-generated client under
  // packages/db/src/generated), so Next must compile them as part of this
  // app instead of treating them as prebuilt node_modules.
  transpilePackages: ["@otaku-sync/db", "@otaku-sync/sync-core"],
  // Keep plain-JavaScript CJS packages out of the server bundle. Next
  // already externalizes `pg` by default; it is listed explicitly so the
  // intent is clear. The Prisma-generated client is intentionally NOT
  // externalized — it lives inside the workspace and must be transpiled.
  serverExternalPackages: ["pg"],
  images: {
    // next/image refuses remote hosts without an allowlist; Google OAuth
    // avatars come from lh3.googleusercontent.com (session.user.image).
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
  // One catch-all rule: every response (pages, APIs, assets) carries the
  // hardened header set above. API routes keep their own CORS handling —
  // these headers don't interfere with it (verified by the OPTIONS smoke
  // checks in scripts/smoke.mjs).
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({
          key,
          value,
        })),
      },
    ];
  },
};

export default nextConfig;
