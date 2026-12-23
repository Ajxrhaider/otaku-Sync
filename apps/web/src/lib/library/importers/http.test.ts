import { test } from "node:test";
import assert from "node:assert/strict";
import { importFetch, safeUrl, retryDelayMs } from "./http.ts";
import { ImportError } from "./types.ts";

const URL_ = "https://api.example.com/v1/lists?page=1";

function mockFetch(responses: Array<Response | "throw">): {
  calls: () => number;
  restore: () => void;
} {
  let i = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    const next = responses[Math.min(i, responses.length - 1)];
    i += 1;
    if (next === "throw") throw new TypeError("fetch failed");
    return next!.clone();
  }) as typeof fetch;
  return {
    calls: () => i,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

test("safeUrl strips nothing sensitive and keeps query", () => {
  assert.equal(safeUrl(URL_), "https://api.example.com/v1/lists?page=1");
  assert.equal(safeUrl("not a url"), "not a url");
});

test("retryDelayMs honours Retry-After seconds, caps at 30s, else expo", () => {
  const withHeader = (v: string | null) =>
    new Response(null, { headers: v ? { "retry-after": v } : {} });
  assert.equal(retryDelayMs(withHeader("2"), 0, 1000), 2000);
  assert.equal(retryDelayMs(withHeader("999"), 0, 1000), 30_000);
  assert.equal(retryDelayMs(withHeader(null), 2, 1000), 4000);
  assert.equal(retryDelayMs(withHeader("junk"), 1, 1000), 2000);
});

test("429 twice (Retry-After 0) then 200 → succeeds after 3 calls", async () => {
  const m = mockFetch([
    new Response(null, { status: 429, headers: { "retry-after": "0" } }),
    new Response(null, { status: 429, headers: { "retry-after": "0" } }),
    new Response('{"ok":true}', { status: 200 }),
  ]);
  try {
    const res = await importFetch("anilist", URL_, {}, { baseDelayMs: 1 });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(m.calls(), 3);
  } finally {
    m.restore();
  }
});

test("final failure carries method, path, status and body head", async () => {
  const m = mockFetch([
    new Response('{"error":"unknown attribute progressed_at"}', {
      status: 400,
    }),
  ]);
  try {
    await assert.rejects(
      () => importFetch("kitsu", URL_, { method: "GET" }, { retries: 0 }),
      (err: unknown) => {
        assert.ok(err instanceof ImportError);
        assert.match(
          err.message,
          /GET https:\/\/api\.example\.com\/v1\/lists\?page=1 → 400; \{"error"/,
        );
        return true;
      },
    );
    assert.equal(m.calls(), 1);
  } finally {
    m.restore();
  }
});

test("network error retries then surfaces as ImportError", async () => {
  const m = mockFetch(["throw", new Response(null, { status: 200 })]);
  try {
    const res = await importFetch(
      "simkl",
      URL_,
      {},
      {
        retries: 2,
        baseDelayMs: 1,
      },
    );
    assert.equal(res.status, 200);
    assert.equal(m.calls(), 2);
  } finally {
    m.restore();
  }

  const m2 = mockFetch(["throw"]);
  try {
    await assert.rejects(
      () => importFetch("simkl", URL_, {}, { retries: 1, baseDelayMs: 1 }),
      (err: unknown) => {
        assert.ok(err instanceof ImportError);
        assert.match(err.message, /network error/);
        assert.match(err.message, /api\.example\.com/);
        return true;
      },
    );
  } finally {
    m2.restore();
  }
});
