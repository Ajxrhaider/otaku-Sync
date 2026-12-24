import { test } from "node:test";
import assert from "node:assert/strict";
import { isNetworkError, probeFailure } from "./probe-failure.ts";

test("isNetworkError: DNS/timeout/cause-coded failures are network", () => {
  const dns = new TypeError("fetch failed");
  (dns as { cause?: unknown }).cause = { code: "EAI_AGAIN" };
  assert.equal(isNetworkError(dns), true);

  const timeout = new Error("The operation was aborted due to timeout");
  timeout.name = "TimeoutError";
  assert.equal(isNetworkError(timeout), true);

  const prismaDown = new Error(
    "Can't reach database server at `ep-x.pooler.neon.tech:5432`",
  );
  assert.equal(isNetworkError(prismaDown), true);

  assert.equal(isNetworkError(new Error("boom")), false);
  assert.equal(isNetworkError(null), false);
});

test("probeFailure: 401/400/403 = honest rejection", () => {
  for (const status of [400, 401, 403]) {
    const f = probeFailure("myanimelist", { status });
    assert.match(f.error, /MyAnimeList rejected the stored token\./);
    assert.equal(f.status, 502);
  }
  const mu = probeFailure("mangaupdates", { status: 401, noun: "session" });
  assert.match(mu.error, /MangaUpdates rejected the stored session\./);
});

test("probeFailure: 429/5xx never claim the token was judged", () => {
  const rate = probeFailure("anilist", { status: 429 });
  assert.match(rate.error, /rate-limiting/);
  assert.match(rate.error, /not judged/);

  const down = probeFailure("simkl", { status: 503 });
  assert.match(down.error, /server issues \(HTTP 503\)/);
  assert.match(down.error, /not a token problem/);
});

test("probeFailure: network errors say unreachable, not rejected", () => {
  const dns = new TypeError("fetch failed");
  (dns as { cause?: unknown }).cause = { code: "EAI_AGAIN" };
  const f = probeFailure("kitsu", { err: dns });
  assert.match(f.error, /Kitsu unreachable \(network\/timeout\)/);
  assert.match(f.error, /was not judged/);
  assert.doesNotMatch(f.error, /rejected/);

  const weird = probeFailure("shikimori", { err: new Error("boom") });
  assert.match(weird.error, /failed unexpectedly/);
  assert.doesNotMatch(weird.error, /rejected/);
});

test("HTTP 404 falls back to the honest not-judged message", () => {
  const f = probeFailure("myanimelist", { status: 404 });
  assert.match(f.error, /MyAnimeList probe failed \(HTTP 404\)/);
  assert.match(f.error, /was not judged/);
  assert.doesNotMatch(f.error, /rejected/);
  assert.equal(f.status, 502);
});

test("MAL test probe uses the documented /users/@me path", async () => {
  // Regression: /users/me does not exist on MAL v2 and answered 404,
  // so the Test button reported "token not judged" for healthy links.
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(
    new URL("../app/api/credentials/test/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(src, /api\.myanimelist\.net\/v2\/users\/@me/);
  // No fetch may target the nonexistent /users/me path (comments may
  // mention it, so anchor on the fetch call itself).
  assert.doesNotMatch(
    src,
    /fetch\("https:\/\/api\.myanimelist\.net\/v2\/users\/me"/,
  );
});
