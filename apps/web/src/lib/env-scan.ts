// apps/web/src/lib/env-scan.ts
//
// Deployment diagnostics for the zero-sign-in-method landing state.
// Answers the question "WHY is no sign-in method configured?" with facts
// an operator can act on — file names and key NAMES only, never values:
//
//   • which .env files actually exist (apps/web/ + repo root, every
//     .env* variant — the same discovery next.config.ts merges);
//   • per provider, whether the id/secret halves are set, missing, or
//     present-but-empty;
//   • near-miss keys: credential-looking names that are almost certainly
//     the wrong variable (ANILIST_SECRET → ANILIST_CLIENT_SECRET, …).
//
// Server-only (reads the filesystem) — never import from client code.
// The effective-value view is process.env: next.config.ts has already
// merged repo-root files into it before any request runs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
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

export interface EnvDiagnostics {
  /** Relative labels of every env file found (e.g. "apps/web/.env.local"). */
  files: string[];
  /** Effective provider states (merged process.env view). */
  providers: ProviderEnvState[];
  /** Recognized credential keys that exist but are empty (names only). */
  emptyKeys: string[];
  /** Wrong-name keys found → the canonical name to rename them to. */
  nearMiss: { found: string; suggest: string }[];
}

// Locate apps/web WITHOUT import.meta.dirname: this module is bundled
// into .next chunks at build time, where import.meta.dirname is undefined
// (it crashed `next build` page-data collection once). process.cwd() is
// apps/web whenever next dev/build/start runs (turbo runs the task with
// that cwd); the nested check covers tools invoked from the repo root.
function resolveAppDir(): string {
  const cwd = process.cwd();
  if (existsSync(path.join(cwd, "next.config.ts"))) return cwd;
  const nested = path.join(cwd, "apps/web");
  if (existsSync(path.join(nested, "next.config.ts"))) return nested;
  return cwd;
}
const APP_DIR = resolveAppDir();
const REPO_ROOT = path.join(APP_DIR, "../..");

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
 * value. process.env can't answer this: next.config.ts deliberately does
 * not merge empty values (so a blank line can't shadow a real one), and
 * Next itself never reads repo-root files — the file is the only place
 * "ANILIST_CLIENT_ID=" with nothing after it is visible.
 */
function emptyKeysInFiles(dirs: string[], recognized: string[]): Set<string> {
  const found = new Set<string>();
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
          if (m && m[2].trim() === "" && recognized.includes(m[1])) {
            found.add(m[1]);
          }
        }
      } catch {
        // Unreadable file — skip (same tolerance as the loader).
      }
    }
  }
  return found;
}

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
 * Full diagnostics. Cheap (directory listings + string checks) and safe
 * to render publicly: outputs are file labels and key names only.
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
  // but are empty — a present-but-blank line is the classic "I only
  // filled in half the file" mistake.
  const recognized = [
    "ANILIST_CLIENT_ID",
    "ANILIST_CLIENT_SECRET",
    "MAL_CLIENT_ID",
    "MAL_CLIENT_SECRET",
    "AUTH_GOOGLE_ID",
    "AUTH_GOOGLE_SECRET",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
  ];
  const emptyInFiles = emptyKeysInFiles([APP_DIR, REPO_ROOT], recognized);
  const emptyKeys = recognized.filter(
    (key) => emptyInFiles.has(key) && eff(key) === "",
  );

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

  return { files, providers, emptyKeys, nearMiss };
}
