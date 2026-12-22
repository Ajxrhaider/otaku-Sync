// @otaku-sync/sync-core — shared domain core for every surface.
// Web, mobile, desktop and the extension all import from here; the sync
// engine and platform adapters implement against these types.

export * from "./types.ts";
export * from "./conflict.ts";
export * from "./hierarchy.ts";
export * from "./schema.ts";
export * from "./adapter.ts";
