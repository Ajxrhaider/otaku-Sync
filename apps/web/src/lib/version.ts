// apps/web/src/lib/version.ts
//
// Single source of truth for the displayed app version. Keep it in step
// with CHANGELOG.md releases (the repo's A0.0.x tag convention): the
// settings page and GET /api/health both read this constant, so the two
// can never drift apart.
export const APP_VERSION = "A0.0.12";
