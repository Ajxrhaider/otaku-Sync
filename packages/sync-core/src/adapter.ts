// Platform adapter contract + registry — the seam between the sync engine and
// the ten tracking services. No adapter implementations live here yet (they
// arrive per platform: official API tiers first, scrapers/extension last);
// this file fixes the interface everything must implement, including how each
// platform authenticates and what it can do, so the mutation dispatcher can
// treat all ten uniformly.

import type { Platform, ProgressMutation } from "./types.ts";

/** How a platform's credentials are obtained/stored. */
export type AuthMechanism =
  "oauth2" | "api-key" | "session-cookie" | "credential";

export interface AdapterCapabilities {
  read: boolean;
  write: boolean;
  /** Requests per hour once documented per platform (audit gap noted in the
   *  2026-12 architecture doc — fill in as each adapter lands). */
  rateLimitPerHour?: number;
}

export interface ApplyResult {
  ok: boolean;
  /** ISO-8601 instant the platform accepted (or rejected) the mutation. */
  appliedAt: string;
  /** Platform-side record id when the API returns one. */
  remoteId?: string;
  error?: string;
}

/**
 * Per-request context the dispatcher hands every adapter: a ProgressMutation
 * is client-shaped and carries no user identity, so whose stored credentials
 * to use travels alongside it instead (auth stays out of the mutation wire
 * format, which mobile/desktop/extension all serialize).
 */
export interface ApplyContext {
  /** Authenticated user whose stored tracker credentials the adapter may use. */
  userId: string;
}

export interface PlatformAdapter {
  readonly platform: Platform;
  readonly auth: AuthMechanism;
  readonly capabilities: AdapterCapabilities;
  /** Latest remote progress for a user's entry, as a mutation-shaped record
   *  (null when the platform has no entry yet). */
  getProgress(
    userId: string,
    externalId: string,
  ): Promise<ProgressMutation | null>;
  /** Push one resolved mutation to the platform on behalf of `ctx.userId`. */
  applyProgress(
    mutation: ProgressMutation,
    ctx: ApplyContext,
  ): Promise<ApplyResult>;
}

/** Registry the mutation dispatcher reads from — one adapter per platform. */
export class AdapterRegistry {
  private readonly adapters = new Map<Platform, PlatformAdapter>();

  register(adapter: PlatformAdapter): void {
    if (this.adapters.has(adapter.platform)) {
      throw new Error(`Adapter already registered for: ${adapter.platform}`);
    }
    this.adapters.set(adapter.platform, adapter);
  }

  get(platform: Platform): PlatformAdapter {
    const adapter = this.adapters.get(platform);
    if (!adapter) {
      throw new Error(
        `No adapter registered for: ${platform}. Add one before dispatching to it.`,
      );
    }
    return adapter;
  }

  has(platform: Platform): boolean {
    return this.adapters.has(platform);
  }

  list(): PlatformAdapter[] {
    return [...this.adapters.values()];
  }
}

/** Default registry shared by the app (one per process, like prisma client). */
export const registry = new AdapterRegistry();
