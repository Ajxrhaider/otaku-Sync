// apps/web/src/lib/trackers/adapters/http.ts
//
// Tiny fetch wrapper shared by the sync-push adapters: JSON in/out, bounded
// timeout, never throws — returns a normalized { status, ok, json, text } so
// every adapter handles provider rejections the same way.
import type { ProgressMutation } from "@otaku-sync/sync-core";
import type { Platform } from "@otaku-sync/sync-core";

export interface ProviderResponse {
  status: number;
  ok: boolean;
  /** Parsed body when the response was JSON, else null. */
  json: Record<string, unknown> | unknown[] | null;
  text: string;
}

export async function providerFetch(
  url: string,
  init: {
    method?: string;
    headers?: HeadersInit;
    /** Serialized by the wrapper when not already a string. */
    body?: string | Record<string, unknown> | unknown[];
    timeoutMs?: number;
  } = {},
): Promise<ProviderResponse> {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  let body = init.body;
  if (body !== undefined && typeof body !== "string") {
    body = JSON.stringify(body);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
  }
  try {
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers,
      body: body as string | undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
    });
    const text = await res.text();
    let json: ProviderResponse["json"] = null;
    try {
      json = text ? (JSON.parse(text) as ProviderResponse["json"]) : null;
    } catch {
      json = null;
    }
    return { status: res.status, ok: res.ok, json, text };
  } catch (err) {
    console.error("[sync-push] provider request failed:", url, err);
    return { status: 0, ok: false, json: null, text: "" };
  }
}

/** Standard failure ApplyResult for adapters. */
export function fail(error: string): {
  ok: false;
  appliedAt: string;
  error: string;
} {
  return { ok: false, appliedAt: new Date().toISOString(), error };
}

/** Standard success ApplyResult for adapters. */
export function ok(remoteId?: string): {
  ok: true;
  appliedAt: string;
  remoteId?: string;
} {
  return remoteId === undefined
    ? { ok: true, appliedAt: new Date().toISOString() }
    : { ok: true, appliedAt: new Date().toISOString(), remoteId };
}

/**
 * Build the ProgressMutation shape getProgress must return (contract:
 * "latest remote progress … as a mutation-shaped record").
 */
export function remoteMutation(
  platform: Platform,
  externalId: string,
  kind: ProgressMutation["kind"],
  set: ProgressMutation["set"],
  updatedAt = new Date().toISOString(),
): ProgressMutation {
  return {
    id: `remote:${platform}:${externalId}`,
    platform,
    externalId,
    kind,
    surface: "web",
    updatedAt,
    set,
  };
}
