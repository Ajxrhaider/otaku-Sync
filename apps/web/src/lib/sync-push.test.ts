// apps/web/src/lib/sync-push.test.ts
//
// Unit tests for the push dispatcher's status contract, using an injected
// AdapterRegistry of fakes (no network, no credentials, no real DB — the
// audit-row writes soft-fail when the database is unavailable). Run via
// `pnpm --filter web test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AdapterRegistry,
  type ApplyResult,
  type PlatformAdapter,
  type ProgressMutation,
} from "@otaku-sync/sync-core";
import { pushMutation } from "./sync-push";

function mutation(overrides: Partial<ProgressMutation> = {}): ProgressMutation {
  return {
    id: "m1",
    platform: "anilist",
    externalId: "123",
    kind: "anime",
    surface: "web",
    updatedAt: "2026-12-18T00:00:00Z",
    set: { episode: 4 },
    ...overrides,
  };
}

function fakeAdapter(
  platform: ProgressMutation["platform"],
  result: ApplyResult | Error,
  capabilities: PlatformAdapter["capabilities"] = { read: true, write: true },
): PlatformAdapter {
  return {
    platform,
    auth: "oauth2",
    capabilities,
    async getProgress() {
      return null;
    },
    async applyProgress() {
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

const ACCEPTED: ApplyResult = {
  ok: true,
  appliedAt: "2026-12-18T00:00:01Z",
  remoteId: "42",
};

test("accepted push → 200 with the provider result", async () => {
  const reg = new AdapterRegistry();
  reg.register(fakeAdapter("anilist", ACCEPTED));
  const outcome = await pushMutation("user-1", mutation(), {
    registry: reg,
    audit: false,
  });
  assert.equal(outcome.httpStatus, 200);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result?.remoteId, "42");
});

test("no adapter for the platform → 501 (anidb / anime-planet)", async () => {
  const reg = new AdapterRegistry(); // empty: anidb deliberately absent
  const outcome = await pushMutation(
    "user-1",
    mutation({ platform: "anidb" }),
    { registry: reg, audit: false },
  );
  assert.equal(outcome.httpStatus, 501);
  assert.match(outcome.error ?? "", /No sync adapter/);
});

test("read-only capability → 501", async () => {
  const reg = new AdapterRegistry();
  reg.register(fakeAdapter("kitsu", ACCEPTED, { read: true, write: false }));
  const outcome = await pushMutation(
    "user-1",
    mutation({ platform: "kitsu" }),
    {
      registry: reg,
      audit: false,
    },
  );
  assert.equal(outcome.httpStatus, 501);
  assert.match(outcome.error ?? "", /read-only/);
});

test("not-connected → 403", async () => {
  const reg = new AdapterRegistry();
  reg.register(
    fakeAdapter("simkl", { ok: false, appliedAt: "x", error: "not-connected" }),
  );
  const outcome = await pushMutation(
    "user-1",
    mutation({ platform: "simkl" }),
    {
      registry: reg,
      audit: false,
    },
  );
  assert.equal(outcome.httpStatus, 403);
  assert.match(outcome.error ?? "", /not connected/);
});

test("unsupported media kind → 400", async () => {
  const reg = new AdapterRegistry();
  reg.register(
    fakeAdapter("mangaupdates", {
      ok: false,
      appliedAt: "x",
      error: "unsupported-kind",
    }),
  );
  const outcome = await pushMutation(
    "user-1",
    mutation({ platform: "mangaupdates" }),
    { registry: reg, audit: false },
  );
  assert.equal(outcome.httpStatus, 400);
});

test("provider throttle → 429, not-found → 404, token rejected → 403", async () => {
  const cases: Array<[ApplyResult["error"], number]> = [
    ["throttled", 429],
    ["not-found", 404],
    ["unauthorized", 403],
    ["bad-external-id", 400],
    ["nothing-to-set", 400],
    ["rejected", 502],
    ["adapter-failed", 502],
    [undefined, 502], // unknown failure stays a 502
  ];
  for (const [error, expected] of cases) {
    const reg = new AdapterRegistry();
    reg.register(
      fakeAdapter("shikimori", {
        ok: false,
        appliedAt: "x",
        ...(error ? { error } : {}),
      }),
    );
    const outcome = await pushMutation(
      "user-1",
      mutation({ platform: "shikimori" }),
      { registry: reg, audit: false },
    );
    assert.equal(
      outcome.httpStatus,
      expected,
      `error=${String(error)} should map to ${expected}`,
    );
  }
});

test("adapter that throws → 502 (never propagates to the route)", async () => {
  const reg = new AdapterRegistry();
  reg.register(fakeAdapter("mangabaka", new Error("boom")));
  const outcome = await pushMutation(
    "user-1",
    mutation({ platform: "mangabaka" }),
    { registry: reg, audit: false },
  );
  assert.equal(outcome.httpStatus, 502);
  assert.equal(outcome.ok, false);
});
