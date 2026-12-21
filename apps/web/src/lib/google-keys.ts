// apps/web/src/lib/google-keys.ts
//
// Single source of truth for "does this deployment have Google OAuth
// credentials?" and for reading them.
//
// Why a helper: FOUR call sites used to re-implement the check with
// slightly different rules — auth.ts registered the provider on
// AUTH_GOOGLE_ID ALONE (an ID without a secret produced a button that
// 500'd at the callback), the landing page checked only the ID too, and
// Setup status / /api/health checked the pair. The .env.example also
// documents GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET as accepted aliases,
// which nothing actually read. This module fixes all of that:
//
//   • BOTH halves must be present (id alone is never enough);
//   • AUTH_GOOGLE_ID/SECRET preferred, GOOGLE_CLIENT_ID/SECRET accepted
//     as fallbacks (documented aliases — now real);
//   • values are trimmed; empty/whitespace-only counts as unset.
export interface GoogleCredentials {
  clientId: string;
  clientSecret: string;
}

/**
 * Google OAuth credentials when configured, null otherwise. Callers treat
 * null as "Google sign-in is not available on this deployment".
 */
export function getGoogleCredentials(): GoogleCredentials | null {
  const clientId = (
    process.env.AUTH_GOOGLE_ID ||
    process.env.GOOGLE_CLIENT_ID ||
    ""
  ).trim();
  const clientSecret = (
    process.env.AUTH_GOOGLE_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    ""
  ).trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
