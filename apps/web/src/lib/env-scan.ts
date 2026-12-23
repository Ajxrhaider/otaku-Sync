// apps/web/src/lib/env-scan.ts
//
// Deployment diagnostics for the zero-sign-in-method landing state.
// Answers the question "WHY is no sign-in method configured?" with facts
// an operator can act on — file names and key NAMES only, never values:
//
//   • which .env files actually exist (apps/web/ + repo root, every
//     .env* variant — the same discovery next.config.ts merges);
//   • per provider, whether the id/secret halves are set, missing, or
//     present-but-empty (WITH the file each empty key sits in);
//   • near-miss keys: credential-looking names that are almost certainly
//     the wrong variable (ANILIST_SECRET → ANILIST_CLIENT_SECRET, …);
//   • a credential SWEEP: recognized keys holding real values in files
//     the app never reads (mykeys.txt, notes.json, …) — "your keys ARE
//     in the repo, just not in an .env* file".
//
// Value handling matches next.config.ts: BOM-stripped, curly quotes
// straightened, and a leading quote takes the content up to its match
// (so KEY="value" counts as set and KEY="" counts as empty).
//
// Server-only (reads the filesystem) — never import from client code.
// The effective-value view is process.env: next.config.ts has already
// merged repo-root files into it before any request runs.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** One sign-in provider's credential halves as the app sees them. */
export interface ProviderEnvState {
  /** Stable id used by auth.ts / setup-status. */
  id: string;
  /** Human label for notices. */
  label: string;
  /** Client id present AND non-empty. */
  idSet: boolean;
  /** Client secret present AND non-empty. */
  secretSet: boolean;
  /** Key names that carry this provider's halves (for precise messages). */
  idKey: string;
  secretKey: string;
}

/** A credential value found in a file the app does NOT read. */
export interface SweepHit {
  /** Repo-relative file label (never a value). */
  file: string;
  /** Credential key names seen with non-empty values there. */
  keys: string[];
}

export interface EnvDiagnostics {
  /** Relative labels of every env file found (e.g. "apps/web/.env.local"). */
  files: string[];
  /** Effective provider states (merged process.env view). */
  providers: ProviderEnvState[];
  /** Recognized credential keys that exist but are empty (names only). */
  emptyKeys: string[];
  /** Empty key → the env files where it is blank (for precise messages). */
  emptyKeyFiles: Record<string, string[]>;
  /** Wrong-name keys found → the canonical name to rename them to. */
  nearMiss: { found: string; suggest: string }[];
  /** Credential values found outside every .env* file. */
  sweep: SweepHit[];
}

// Locate apps/web WITHOUT import.meta.dirname: this module is bundled
// into .next chunks at build time, where import.meta.dirname is undefined
// (it crashed `next build` page-data collection once). process.cwd() is
// apps/web whenever next dev/build/start runs (turbo runs the task with
// that cwd); the nested check covers tools invoked from the repo root.
function resolveAppDir(): string {
  const cwd = process.cwd();
  // turbopackIgnore markers: this dynamic discovery is intentional (the
  // module runs under dev AND build AND serves /status + /api/health),
  // but Turbopack's static analysis otherwise traces the WHOLE project
  // into the server bundle — Next warns this can blow past deployment
  // size limits. Runtime behaviour is unchanged; only the trace opt-out.
  if (
    existsSync(
      /*turbopackIgnore: true*/ path.join(
        /*turbopackIgnore: true*/ cwd,
        "next.config.ts",
      ),
    )
  )
    return cwd;
  const nested = path.join(/*turbopackIgnore: true*/ cwd, "apps/web");
  if (
    existsSync(
      /*turbopackIgnore: true*/ path.join(
        /*turbopackIgnore: true*/ nested,
        "next.config.ts",
      ),
    )
  )
    return nested;
  return cwd;
}
const APP_DIR = resolveAppDir();
const REPO_ROOT = path.join(/*turbopackIgnore: true*/ APP_DIR, "../..");

/** The credential keys this scan understands (names only, never values). */
const CREDENTIAL_KEYS = [
  "ANILIST_CLIENT_ID",
  "ANILIST_CLIENT_SECRET",
  "MAL_CLIENT_ID",
  "MAL_CLIENT_SECRET",
  "AUTH_GOOGLE_ID",
  "AUTH_GOOGLE_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  // Optional pair: Kitsu works with NO keys (password grant), but a
  // self-hosted app registration is honored when both halves are set.
  "KITSU_CLIENT_ID",
  "KITSU_CLIENT_SECRET",
  "SIMKL_CLIENT_ID",
  "SIMKL_CLIENT_SECRET",
  // Shikimori confidential client (its redirect URI ships with a
  // template default, so only the two secret halves can be "empty").
  "SHIKIMORI_CLIENT_ID",
  "SHIKIMORI_CLIENT_SECRET",
  // MangaBaka confidential Web client (redirect ships with a template
  // default — same rule as Simkl/Shikimori).
  "MANGABAKA_CLIENT_ID",
  "MANGABAKA_CLIENT_SECRET",
  "AUTH_SECRET",
] as const;

/**
 * Normalize an env value the way next.config.ts does: straighten
 * Unicode curly quotes (pasted from docs/chat), then — when the value
 * STARTS with a quote — take only the content up to its matching close
 * quote so trailing comments drop away. KEY="" normalizes to "".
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

/** Files named like env config; templates (*.example*) never count. */
function listEnvFiles(dir: string, prefix: string): string[] {
  try {
    return readdirSync(dir)
      .filter((entry) => entry.startsWith(".env") && !entry.includes("example"))
      .sort()
      .map((entry) => `${prefix}${entry}`);
  } catch {
    return [];
  }
}

/**
 * Recognized credential keys that appear in an env file with an EMPTY
 * value, mapped to the files where they are blank. process.env can't
 * answer this: next.config.ts deliberately does not merge empty values
 * (so a blank line can't shadow a real one), and Next itself never reads
 * repo-root files — the file is the only place "ANILIST_CLIENT_ID=" or
 * ANILIST_CLIENT_ID="" with no real value is visible.
 */
function emptyKeysInFiles(
  dirs: string[],
  recognized: readonly string[],
): { empty: Map<string, string[]>; nonEmpty: Set<string> } {
  const empty = new Map<string, string[]>();
  const nonEmpty = new Set<string>();
  for (const dir of dirs) {
    for (const entry of listEnvFiles(dir, "")) {
      try {
        const raw = readFileSync(path.join(dir, entry), "utf8").replace(
          /^\uFEFF/,
          "",
        );
        for (const line of raw.split("\n")) {
          const m = line.match(
            /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/,
          );
          if (!m || !recognized.includes(m[1])) continue;
          if (stripValue(m[2]) === "") {
            const label =
              path.basename(dir) === path.basename(REPO_ROOT)
                ? entry
                : `apps/web/${entry}`;
            const list = empty.get(m[1]) ?? [];
            if (!list.includes(label)) list.push(label);
            empty.set(m[1], list);
          } else {
            nonEmpty.add(m[1]);
          }
        }
      } catch {
        // Unreadable file — skip (same tolerance as the loader).
      }
    }
  }
  // A key blank in one file but set in another is NOT "empty" (the
  // loader's precedence picks the real value) — callers intersect.
  return { empty, nonEmpty };
}

// Directories never swept (dot-folders, deps, build output) and file
// types never swept (source, docs, lockfiles) — the sweep exists to find
// a stray keys file, not to crawl the repository.
const SWEEP_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".cache",
]);
const SWEEP_CODE_EXT = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".map",
  ".prisma",
  ".css",
  ".html",
  ".md",
  ".mdx",
  ".lock",
]);
const SWEEP_TEXT_EXT = new Set([
  ".txt",
  ".json",
  ".ini",
  ".cfg",
  ".conf",
  ".yaml",
  ".yml",
  ".properties",
  ".csv",
  ".log",
  ".env",
]);
// Filename signal strong enough to sweep even a code/docs extension
// (keys.txt obviously; README.md obviously not — it lacks the signal).
const SWEEP_NAME_SIGNAL = /(env|key|secret|cred|token|auth|private|backup)/i;
// Placeholder values that look like values but aren't (template filler).
const PLACEHOLDER =
  /^(x{3,}|example|changeme|change-?me|your[-_]|todo|paste|insert|xxx)/i;

/**
 * Sweep NON-env files at the repo root and apps/web for recognized
 * credential keys holding real values — the "my keys are in the root of
 * the repo" case where the keys live in mykeys.txt / notes.json / an
 * old backup instead of an .env* file. Returns file labels + key names
 * only; values never leave this function.
 */
function sweepCredentials(): SweepHit[] {
  // 15 s TTL cache — the landing/status/health renders may all fire in
  // one session; re-crawling the repo each time is wasteful.
  const now = Date.now();
  if (sweepCache && now - sweepCache.at < 15_000) return sweepCache.hits;
  const hits: SweepHit[] = [];
  const scanDir = (dir: string, prefix: string, depth: number) => {
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.startsWith(".env")) continue; // env files: parsed above
      if (entry.includes("example")) continue;
      const full = path.join(dir, entry);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (!SWEEP_SKIP_DIRS.has(entry) && depth < 2) {
          // Root + two levels of subdirectories (config/, deploy/, …).
          scanDir(full, `${prefix}${entry}/`, depth + 1);
        }
        continue;
      }
      if (st.size > 200_000) continue;
      const ext = path.extname(entry).toLowerCase();
      const nameHit = SWEEP_NAME_SIGNAL.test(entry);
      if (SWEEP_CODE_EXT.has(ext) && !nameHit) continue;
      if (!SWEEP_TEXT_EXT.has(ext) && !nameHit) continue;
      let raw: string;
      try {
        raw = readFileSync(full, "utf8").replace(/^\uFEFF/, "");
      } catch {
        continue;
      }
      if (raw.includes("\0")) continue; // binary
      const keys = new Set<string>();
      for (const line of raw.split("\n")) {
        // KEY=value  |  KEY: "value" (JSON/YAML) — both separators.
        const m =
          line.match(/^\s*"?([A-Za-z_][A-Za-z0-9_]*)"?\s*[=:]\s*(.+?)\s*$/) ??
          null;
        if (!m) continue;
        if (!(CREDENTIAL_KEYS as readonly string[]).includes(m[1])) continue;
        const value = stripValue(m[2]);
        if (value.length < 4 || PLACEHOLDER.test(value)) continue;
        if (/^https?:|^localhost/i.test(value)) continue;
        keys.add(m[1]);
      }
      if (keys.size > 0) {
        hits.push({ file: `${prefix}${entry}`, keys: [...keys].sort() });
      }
    }
  };
  // Depth cap: root files + two levels of subdirectories is where stray
  // key files live; anything deeper is project source (and filtered by
  // extension anyway). Results are cached briefly — this runs on page
  // renders, not just at startup.
  scanDir(REPO_ROOT, "", 0);
  scanDir(APP_DIR, "apps/web/", 0);
  // A file can be reached from both walks (apps/web is inside the root
  // walk) — dedupe by label, keep the first hit's key set.
  const seen = new Map<string, SweepHit>();
  for (const hit of hits) {
    const prev = seen.get(hit.file);
    if (prev) prev.keys = [...new Set([...prev.keys, ...hit.keys])].sort();
    else seen.set(hit.file, hit);
  }
  const result = [...seen.values()].sort((a, b) =>
    a.file.localeCompare(b.file),
  );
  sweepCache = { at: now, hits: result };
  return result;
}

/** Module-level sweep cache (see sweepCredentials). */
let sweepCache: { at: number; hits: SweepHit[] } | null = null;

/** Trimmed effective value straight from the merged process.env. */
function eff(key: string): string {
  return (process.env[key] ?? "").trim();
}

// Wrong-name → right-name map. Only consulted when the canonical target
// is NOT set, so a correct setup is never nagged about aliases.
const NEAR_MISS: { wrong: string; right: string }[] = [
  { wrong: "ANILIST_ID", right: "ANILIST_CLIENT_ID" },
  { wrong: "ANILIST_SECRET", right: "ANILIST_CLIENT_SECRET" },
  { wrong: "ANILIST_KEY", right: "ANILIST_CLIENT_ID" },
  {
    wrong: "ANILIST_ACCESS_TOKEN",
    right: "ANILIST_CLIENT_ID/SECRET (OAuth app, not a token)",
  },
  { wrong: "MAL_ID", right: "MAL_CLIENT_ID" },
  { wrong: "MAL_SECRET", right: "MAL_CLIENT_SECRET" },
  { wrong: "MAL_KEY", right: "MAL_CLIENT_ID" },
  { wrong: "GOOGLE_ID", right: "AUTH_GOOGLE_ID" },
  { wrong: "GOOGLE_SECRET", right: "AUTH_GOOGLE_SECRET" },
  { wrong: "AUTH_GOOGLE_CLIENT_ID", right: "AUTH_GOOGLE_ID" },
  { wrong: "AUTH_GOOGLE_CLIENT_SECRET", right: "AUTH_GOOGLE_SECRET" },
  { wrong: "NEXTAUTH_SECRET", right: "AUTH_SECRET" },
  { wrong: "NEXTAUTH_URL", right: "NEXT_PUBLIC_APP_URL" },
];

/**
 * Full diagnostics. Cheap (directory listings + small-file reads) and
 * safe to render publicly: outputs are file labels and key names only.
 */
export function getEnvDiagnostics(): EnvDiagnostics {
  const files = [
    ...listEnvFiles(APP_DIR, "apps/web/"),
    ...listEnvFiles(REPO_ROOT, ""),
  ];

  // Effective halves. Google's RAW halves are read here (either naming)
  // so a half-configured Google pair is visible as a partial — the
  // sign-in decision itself still goes through getGoogleCredentials()
  // (both halves required), so button and diagnostic can't disagree.
  const googleId = eff("AUTH_GOOGLE_ID") || eff("GOOGLE_CLIENT_ID");
  const googleSecret = eff("AUTH_GOOGLE_SECRET") || eff("GOOGLE_CLIENT_SECRET");
  const anilistId = eff("ANILIST_CLIENT_ID");
  const anilistSecret = eff("ANILIST_CLIENT_SECRET");
  const malId = eff("MAL_CLIENT_ID");
  const malSecret = eff("MAL_CLIENT_SECRET");

  const providers: ProviderEnvState[] = [
    {
      id: "anilist",
      label: "AniList",
      idSet: anilistId !== "",
      secretSet: anilistSecret !== "",
      idKey: "ANILIST_CLIENT_ID",
      secretKey: "ANILIST_CLIENT_SECRET",
    },
    {
      id: "myanimelist",
      label: "MyAnimeList",
      idSet: malId !== "",
      secretSet: malSecret !== "",
      idKey: "MAL_CLIENT_ID",
      secretKey: "MAL_CLIENT_SECRET",
    },
    {
      id: "google",
      label: "Google",
      idSet: googleId !== "",
      secretSet: googleSecret !== "",
      idKey: "AUTH_GOOGLE_ID (or GOOGLE_CLIENT_ID)",
      secretKey: "AUTH_GOOGLE_SECRET (or GOOGLE_CLIENT_SECRET)",
    },
  ];

  // Recognized credential keys (canonical + supported aliases) that exist
  // but are empty — a present-but-blank line (bare OR quoted-empty) is
  // the classic "template never filled in" mistake.
  const recognized = [
    "ANILIST_CLIENT_ID",
    "ANILIST_CLIENT_SECRET",
    "MAL_CLIENT_ID",
    "MAL_CLIENT_SECRET",
    "AUTH_GOOGLE_ID",
    "AUTH_GOOGLE_SECRET",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    // Session secret counts too: present-but-empty here is harmless in
    // dev (auth.ts falls back) but fatal in production — worth surfacing.
    "AUTH_SECRET",
  ];
  // Flag a key when EVERY file occurrence of it is blank. Deliberately
  // does NOT consult process.env: auth.ts injects a dev-fallback
  // AUTH_SECRET at import time, which would otherwise hide a blank
  // template line; conversely a key set in a higher-precedence file
  // lands in `nonEmpty` and is never flagged.
  const { empty: emptyMap, nonEmpty: setInFiles } = emptyKeysInFiles(
    [APP_DIR, REPO_ROOT],
    recognized,
  );
  const emptyKeys = recognized.filter(
    (key) => emptyMap.has(key) && !setInFiles.has(key),
  );
  const emptyKeyFiles: Record<string, string[]> = {};
  for (const key of emptyKeys) emptyKeyFiles[key] = emptyMap.get(key) ?? [];

  // Near-miss detection: wrong name holds a non-empty value while its
  // canonical target is unset (aliases that ARE supported — e.g.
  // GOOGLE_CLIENT_ID — are deliberately absent from NEAR_MISS).
  const nearMiss = NEAR_MISS.filter(({ wrong, right }) => {
    if (eff(wrong) === "") return false;
    // Suggestion text is "NAME" or "NAME/NAME (note)" — any canonical
    // half mentioned there being set means the pair is at least partly
    // right and the alias is harmless, so stay quiet.
    const mentioned = right
      .split(/[ /]/)
      .map((token) => token.replace(/[()]/g, ""))
      .filter((token) =>
        [...recognized, "AUTH_SECRET", "NEXT_PUBLIC_APP_URL"].includes(token),
      );
    return mentioned.every((key) => eff(key) === "");
  }).map(({ wrong, right }) => ({ found: wrong, suggest: right }));

  // Sweep only when the env files themselves yielded nothing — a working
  // deployment never needs to hear about a stray keys file.
  const anyProviderSet = providers.some((p) => p.idSet && p.secretSet);
  const sweep = anyProviderSet ? [] : sweepCredentials();

  return { files, providers, emptyKeys, emptyKeyFiles, nearMiss, sweep };
}
