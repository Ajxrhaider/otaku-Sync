// apps/web/src/lib/setup-status.ts
//
// Shared "which provider keys does this deployment have" checklist —
// BOOLEANS ONLY, never values: this array is rendered on the public
// /status page as well as Settings, so nothing secret may ever enter it.
// Consumed by app/settings/page.tsx (Setup status section) and
// app/status/page.tsx — keeping it here guarantees the two views can
// never disagree about what is configured.
//
// AniList/MAL rows say "sign-in + connect" because those keys do DOUBLE
// duty: they power the tracker-connect flow AND the landing page's
// "Continue with AniList / MyAnimeList" sign-in buttons (a deployment
// with no Google keys can still fully sign in — see lib/oauth-signin.ts).
// The Session-secret row reflects AUTH_SECRET presence (trimmed): in dev
// an empty value runs on auth.ts's local fallback (still worth setting),
// in production preflight blocks the deploy without a real one.
// The Google row goes through lib/google-keys.ts (both halves required,
// AUTH_GOOGLE_* preferred, GOOGLE_* aliases accepted) so it can never
// disagree with what auth.ts actually registers.
import { getGoogleCredentials } from "@/lib/google-keys";

export type SetupRow = {
  /** Human-readable label shown in the checklist UI. */
  label: string;
  /** True when both halves of the credential pair are present in env. */
  ok: boolean;
};

export const SETUP_STATUS: readonly SetupRow[] = [
  {
    label: "Google sign-in",
    ok: Boolean(getGoogleCredentials()),
  },
  {
    label: "AniList sign-in + connect",
    ok: Boolean(
      process.env.ANILIST_CLIENT_ID && process.env.ANILIST_CLIENT_SECRET,
    ),
  },
  {
    label: "MyAnimeList sign-in + connect",
    ok: Boolean(process.env.MAL_CLIENT_ID && process.env.MAL_CLIENT_SECRET),
  },
  {
    label: "Simkl sign-in + connect (SIMKL_* keys)",
    // Needs the full V2 triple — client_id + client_secret + an exact
    // redirect URI (see lib/simkl.ts). Registration is free at
    // simkl.com/settings/developer/.
    ok: Boolean(
      process.env.SIMKL_CLIENT_ID &&
      process.env.SIMKL_CLIENT_SECRET &&
      process.env.SIMKL_REDIRECT_URI,
    ),
  },
  {
    label: "Shikimori sign-in + connect (SHIKIMORI_* keys)",
    // Confidential OAuth client on the canonical shikimori.io host —
    // client_id + client_secret + an exact redirect URI (see
    // lib/shikimori.ts). Registration is free at
    // shikimori.io/oauth/applications.
    ok: Boolean(
      process.env.SHIKIMORI_CLIENT_ID &&
      process.env.SHIKIMORI_CLIENT_SECRET &&
      process.env.SHIKIMORI_REDIRECT_URI,
    ),
  },
  {
    label: "MangaBaka sign-in + connect (MANGABAKA_* keys)",
    // Confidential OAuth Web client with mandatory PKCE S256 —
    // client_id + client_secret + an exact redirect URI (see
    // lib/mangabaka.ts). Registration at mangabaka.org/my/apps/new.
    ok: Boolean(
      process.env.MANGABAKA_CLIENT_ID &&
      process.env.MANGABAKA_CLIENT_SECRET &&
      process.env.MANGABAKA_REDIRECT_URI,
    ),
  },
  {
    label: "AnimeOshi sign-in + connect (ANIMEOSHI_* keys)",
    // PUBLIC OAuth client with PKCE S256 — client_id + an exact
    // redirect URI, no secret (see lib/animeoshi.ts). Client ids are
    // issued by the AnimeOshi team (no self-serve portal).
    ok: Boolean(
      process.env.ANIMEOSHI_CLIENT_ID && process.env.ANIMEOSHI_REDIRECT_URI,
    ),
  },
  {
    label: "Kitsu sign-in + connect (no key needed)",
    // Always ready: Kitsu has no browser authorization flow and no app
    // registration to obtain — the connect form exchanges credentials
    // directly (lib/kitsu.ts). Shown so the checklist matches the
    // landing page, which always offers the Kitsu button.
    ok: true,
  },
  {
    label: "MangaUpdates sign-in + connect (no key needed)",
    // Always ready: the MU API has no OAuth client registration — the
    // connect form exchanges credentials for the session JWT directly
    // (lib/mangaupdates.ts). Matches the always-on landing form.
    ok: true,
  },
  {
    label: "Session secret (AUTH_SECRET)",
    ok: Boolean(process.env.AUTH_SECRET?.trim()),
  },
  { label: "Database", ok: Boolean(process.env.DATABASE_URL) },
] as const;
