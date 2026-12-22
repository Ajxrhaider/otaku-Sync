// packages/sync-core/src/adapter.test.ts
//
// Unit tests for the AdapterRegistry: register/has/get/list semantics
// and the built-in registry contents. Uses node:test — run with the
// package's `test` script (no external test runner dependency).
import { test } from "node:test";
import assert from "node:assert/strict";
import { AdapterRegistry, registry } from "./adapter.ts";
import type { PlatformAdapter } from "./adapter.ts";
import type { ProgressMutation } from "./types.ts";

function fakeAdapter(platform: PlatformAdapter["platform"]): PlatformAdapter {
  return {
    platform,
    auth: "oauth2",
    capabilities: { read: true, write: true },
    async getProgress() {
      return null;
    },
    async applyProgress(mutation: ProgressMutation) {
      return { ok: true, appliedAt: mutation.updatedAt };
    },
  };
}

test("registry registers, fetches and lists adapters", () => {
  const reg = new AdapterRegistry();
  assert.equal(reg.has("anilist"), false);

  reg.register(fakeAdapter("anilist"));
  assert.equal(reg.has("anilist"), true);
  assert.equal(reg.get("anilist").platform, "anilist");
  assert.equal(reg.list().length, 1);
});

test("registering the same platform twice throws", () => {
  const reg = new AdapterRegistry();
  reg.register(fakeAdapter("kitsu"));
  assert.throws(() => reg.register(fakeAdapter("kitsu")), /already registered/);
});

test("fetching an unregistered platform throws a helpful error", () => {
  const reg = new AdapterRegistry();
  assert.throws(() => reg.get("anidb"), /No adapter registered for: anidb/);
});

test("the shared default registry exists and starts empty", () => {
  assert.ok(registry instanceof AdapterRegistry);
  assert.equal(registry.list().length, 0);
});

test("applyProgress result carries the mutation timestamp", async () => {
  const reg = new AdapterRegistry();
  reg.register(fakeAdapter("simkl"));
  const result = await reg.get("simkl").applyProgress(
    {
      id: "x",
      platform: "simkl",
      externalId: "9",
      kind: "anime",
      surface: "web",
      updatedAt: "2026-12-18T00:00:00Z",
      set: { episode: 1 },
    },
    { userId: "user-1" },
  );
  assert.equal(result.ok, true);
  assert.equal(result.appliedAt, "2026-12-18T00:00:00Z");
});
