// Sync-push adapter registry wiring — registers every platform adapter into
// sync-core's shared AdapterRegistry exactly once per process.
//
// Registration is idempotent: Next.js bundles route handlers separately, so
// the same registry instance can be reached from multiple bundles in one
// process — a bare register() would throw "already registered" on the second
// import.
import { registry } from "@otaku-sync/sync-core";
import type { PlatformAdapter } from "@otaku-sync/sync-core";
import { anilistAdapter } from "./anilist";
import { myanimelistAdapter } from "./myanimelist";
import { kitsuAdapter } from "./kitsu";
import { shikimoriAdapter } from "./shikimori";
import { simklAdapter } from "./simkl";
import { mangaupdatesAdapter } from "./mangaupdates";
import { mangabakaAdapter } from "./mangabaka";

/** Every adapter this deployment ships (the 7 connected platforms). */
export const APP_ADAPTERS: PlatformAdapter[] = [
  anilistAdapter,
  myanimelistAdapter,
  kitsuAdapter,
  shikimoriAdapter,
  simklAdapter,
  mangaupdatesAdapter,
  mangabakaAdapter,
];

/** Register all app adapters into the shared registry (idempotent). */
export function registerAppAdapters(): void {
  for (const adapter of APP_ADAPTERS) {
    if (!registry.has(adapter.platform)) {
      registry.register(adapter);
    }
  }
}
