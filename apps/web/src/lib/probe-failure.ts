// apps/web/src/lib/probe-failure.ts
//
// Test-connection failures come in two very different flavors and the
// UI must not conflate them:
//
//   1. REJECTION — the provider answered and refused the credential
//      (HTTP 400/401/403). Action: Disconnect → Connect.
//   2. NO VERDICT — the provider was never reached (DNS EAI_AGAIN,
//      timeout, connection reset) or was unhealthy (429/5xx). Saying
//      "rejected the stored token" here is a LIE that sends the user
//      reconnecting healthy links during an outage (seen live: a DNS
//      blip produced "MyAnimeList rejected the stored token.").
//
// Pure module — no fetch, no Prisma — so it is unit-testable.

const DISPLAY_NAMES: Record<string, string> = {
  anilist: "AniList",
  myanimelist: "MyAnimeList",
  kitsu: "Kitsu",
  simkl: "Simkl",
  shikimori: "Shikimori",
  mangabaka: "MangaBaka",
  mangaupdates: "MangaUpdates",
};

const NETWORK_CODE =
  /^(EAI_AGAIN|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|EPIPE|ENETDOWN|CERT_|SELF_SIGNED)/;

const NETWORK_TEXT =
  /fetch failed|getaddrinfo|network|socket hang up|other side closed|Can't reach database|P1001|P1008|certificate|tls|ssl/i;

/** True when the error means "we never got an answer", not "refused". */
export function isNetworkError(err: unknown): boolean {
  if (err === null || err === undefined) return false;
  const e = err as {
    name?: string;
    message?: string;
    cause?: { code?: string; message?: string };
  };
  if (e.name === "TimeoutError" || e.name === "AbortError") return true;
  const code = e.cause?.code ?? "";
  if (NETWORK_CODE.test(code)) return true;
  const text = `${e.message ?? String(err)} ${e.cause?.message ?? ""}`;
  return NETWORK_TEXT.test(text);
}

export interface ProbeFailure {
  error: string;
  status: number;
}

/**
 * Map a probe outcome to an honest user-facing message.
 * Pass `err` for thrown failures (network vs unexpected) or `status`
 * for HTTP responses the provider actually returned.
 */
export function probeFailure(
  platform: string,
  outcome: { err?: unknown; status?: number; noun?: "token" | "session" },
): ProbeFailure {
  const name = DISPLAY_NAMES[platform] ?? platform;
  const noun = outcome.noun ?? "token";

  if (outcome.err !== undefined) {
    if (isNetworkError(outcome.err)) {
      return {
        error: `${name} unreachable (network/timeout) — your ${noun} was not judged. Check your connection and retry.`,
        status: 502,
      };
    }
    return {
      error: `${name} probe failed unexpectedly — your ${noun} was not judged. Try again.`,
      status: 502,
    };
  }

  const status = outcome.status ?? 0;
  if (status === 400 || status === 401 || status === 403) {
    return {
      error: `${name} rejected the stored ${noun}.`,
      status: 502,
    };
  }
  if (status === 429) {
    return {
      error: `${name} is rate-limiting requests (HTTP 429) — wait a minute and retry; your ${noun} was not judged.`,
      status: 502,
    };
  }
  if (status >= 500) {
    return {
      error: `${name} is having server issues (HTTP ${status}) — not a ${noun} problem; retry shortly.`,
      status: 502,
    };
  }
  return {
    error: `${name} probe failed (HTTP ${status}) — your ${noun} was not judged.`,
    status: 502,
  };
}
