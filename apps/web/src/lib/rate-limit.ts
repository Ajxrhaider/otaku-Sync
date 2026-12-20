// apps/web/src/lib/rate-limit.ts
//
// Minimal fixed-window rate limiter (methodology adopted from voix-erp's
// bounded login limits). In-memory and per server instance — perfect for
// dev and single-instance deploys; a multi-instance production deployment
// should move the counter to Redis/Upstash or Postgres (documented in
// docs/feature-audit.md). Keys are namespaced by caller (user id or IP) and
// route so one noisy key cannot starve others.

interface Bucket {
  count: number;
  resetAt: number;
}

// Survive dev-server HMR module resets (same globalThis trick as sync-queue).
const globalStore = globalThis as unknown as {
  __otakuSyncRateLimits?: Map<string, Bucket>;
};
const buckets: Map<string, Bucket> = (globalStore.__otakuSyncRateLimits ??=
  new Map());

// Hard cap on tracked keys so a flood of unique keys can't grow memory
// unbounded (oldest-expiring entries are dropped first).
const MAX_KEYS = 10_000;

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the next allowed request (when blocked). */
  retryAfterSec: number;
  remaining: number;
}

/**
 * Count one request against `key`. Returns allowed=false with retryAfter
 * once `limit` requests occur inside `windowMs`.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();

  // Opportunistic cleanup: drop expired buckets when the map is full.
  if (buckets.size >= MAX_KEYS) {
    for (const [k, b] of buckets) {
      if (b.resetAt <= now) buckets.delete(k);
      if (buckets.size < MAX_KEYS) break;
    }
    // Still full? Evict arbitrary oldest entries to bound memory.
    while (buckets.size >= MAX_KEYS) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
  }

  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;
  const allowed = bucket.count <= limit;
  return {
    allowed,
    retryAfterSec: allowed
      ? 0
      : Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    remaining: Math.max(0, limit - bucket.count),
  };
}

/**
 * Best-effort client IP for rate-limit keys. Trusts the first
 * x-forwarded-for value when behind Vercel/Next dev proxy; falls back to
 * "unknown" (still limits, just shared — safer than unlimited).
 */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return headers.get("x-real-ip") ?? "unknown";
}
