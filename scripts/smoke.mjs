#!/usr/bin/env node
// scripts/smoke.mjs — HTTP smoke test against a running Otaku Sync dev/prod
// server (pattern adopted from voix-erp's e2e-browser-smoke, at the HTTP
// level). Start the app first (`pnpm dev`), then run: pnpm smoke
//
// Override the target with SMOKE_BASE_URL (default http://localhost:3000).
// Exits non-zero if any expectation fails; prints a compact report.

const base = (process.env.SMOKE_BASE_URL || "http://localhost:3000").replace(
  /\/$/,
  "",
);

// [method, path, expectedStatus, label]
const CHECKS = [
  ["GET", "/", 200, "landing renders"],
  ["GET", "/api/health", 200, "health endpoint answers"],
  ["GET", "/api/auth/session", 200, "session endpoint answers"],
  ["GET", "/api/credentials", 401, "credentials guarded when logged out"],
  ["GET", "/api/sync/history", 401, "history guarded when logged out"],
  ["GET", "/api/sync/queue", 401, "queue guarded when logged out"],
  ["GET", "/dashboard", 307, "dashboard redirects signed-out users"],
  ["GET", "/settings", 307, "settings redirects signed-out users"],
  ["GET", "/library", 307, "library redirects signed-out users"],
  ["GET", "/discover", 307, "discover redirects signed-out users"],
  ["GET", "/status", 200, "status page renders (live probes degrade)"],
  ["DELETE", "/api/credentials", 401, "disconnect guarded when logged out"],
  ["POST", "/api/credentials/test", 401, "connection test guarded when logged out"],
  ["GET", "/definitely-not-a-route", 404, "404 page for unknown routes"],
  ["OPTIONS", "/api/sync", 204, "sync CORS preflight answers (extension)"],
  ["POST", "/api/sync/push", 401, "push guarded when logged out"],
  ["OPTIONS", "/api/sync/push", 204, "push CORS preflight answers (extension)"],
  // Library service + queue flush (turns 36–37): auth must precede
  // validation, so an anonymous POST answers 401 — never 400/500/429.
  ["GET", "/api/library", 401, "library record guarded when logged out"],
  ["POST", "/api/library/import", 401, "library import guarded when logged out"],
  ["POST", "/api/library/update", 401, "library update guarded when logged out"],
  ["POST", "/api/library/remove", 401, "library remove guarded when logged out"],
  ["POST", "/api/library/bulk", 401, "library bulk edit guarded when logged out"],
  ["POST", "/api/sync/queue/flush", 401, "queue flush guarded when logged out"],
];

let failed = 0;

console.log(`\n🧪 Otaku Sync smoke — ${base}\n`);

for (const [method, path, expected, label] of CHECKS) {
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      redirect: "manual",
      headers: { accept: "application/json, text/html" },
    });
    const ok = res.status === expected;
    if (!ok) failed += 1;
    console.log(
      `  ${ok ? "✓" : "✗"} ${method} ${path} → ${res.status} (expected ${expected}) — ${label}`,
    );
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${method} ${path} — request failed: ${err.message}`);
  }
}

// Extra content assertions on the health payload (includes the release
// version so a stale deployment is immediately visible in probes).
try {
  const health = await fetch(`${base}/api/health`).then((r) => r.json());
  const shapeOk =
    typeof health.status === "string" &&
    typeof health.database === "string" &&
    typeof health.version === "string";
  if (!shapeOk) failed += 1;
  console.log(
    `  ${shapeOk ? "✓" : "✗"} health payload shape (status/database/version) — status=${health.status} version=${health.version ?? "?"}`,
  );
} catch {
  failed += 1;
  console.log("  ✗ health payload unreadable");
}

console.log(
  `\n${failed === 0 ? "✅ all smoke checks passed" : `❌ ${failed} check(s) failed`}\n`,
);
process.exit(failed === 0 ? 0 : 1);
