#!/usr/bin/env node
// scripts/smoke-deploy.mjs — deployment-acceptance smoke for a LIVE
// Otaku Sync origin. Stricter than scripts/smoke.mjs (which verifies
// routing/auth-guard behavior): this one asserts the deployment is
// actually READY — database reachable, auth tables present, security
// headers applied, release version reported.
//
// GET-only. Never mutates anything, never touches tracker providers,
// never sends real data. Usage:
//
//   SMOKE_BASE_URL=https://otaku-test.hizakilabs.com node scripts/smoke-deploy.mjs
//
// Pre-database local runs (health legitimately "degraded"):
//   ALLOW_DEGRADED=1 SMOKE_BASE_URL=http://127.0.0.1:3100 node scripts/smoke-deploy.mjs

const base = (process.env.SMOKE_BASE_URL || "").replace(/\/$/, "");
if (!base) {
  console.error("Set SMOKE_BASE_URL=https://<your test domain>");
  process.exit(2);
}
const allowDegraded = process.env.ALLOW_DEGRADED === "1";
const isHttps = base.startsWith("https://");

let failed = 0;
const report = (ok, label, detail = "") => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
};

console.log(`\n🧪 Otaku Sync deploy smoke — ${base}${allowDegraded ? " (ALLOW_DEGRADED)" : ""}\n`);

// 1) Landing page renders.
try {
  const res = await fetch(`${base}/`, { redirect: "manual" });
  report(res.status === 200, `GET / → ${res.status} (landing)`, `expected 200`);

  // 2) Security headers (next.config SECURITY_HEADERS + prod HSTS).
  const hdr = (k) => res.headers.get(k)?.toLowerCase() ?? "";
  report(hdr("x-content-type-options") === "nosniff", "X-Content-Type-Options: nosniff");
  report(hdr("x-frame-options") === "deny", "X-Frame-Options: DENY");
  report(hdr("content-security-policy").includes("frame-ancestors 'none'"), "CSP frame-ancestors 'none'");
  if (isHttps) {
    report(
      hdr("strict-transport-security").includes("max-age="),
      "Strict-Transport-Security (production build)",
      hdr("strict-transport-security") || "missing",
    );
  } else {
    console.log("  ⚠ HSTS not asserted — origin is plain HTTP (expected for local runs)");
  }
} catch (err) {
  report(false, "GET / reachable", err.message);
}

// 3) Health: process + DATABASE + auth tables + release version.
try {
  const res = await fetch(`${base}/api/health`);
  const body = await res.json();
  report(res.status === 200, `GET /api/health → ${res.status}`);
  report(typeof body.version === "string" && body.version.length > 0, "health reports release version", `version=${body.version ?? "?"}`);
  if (allowDegraded) {
    report(
      body.status === "ok" || body.status === "degraded",
      "health status readable",
      `status=${body.status} database=${body.database}`,
    );
    if (body.database !== "up") {
      console.log("  ⚠ database not up (allowed by ALLOW_DEGRADED — expected before db:push/env)");
    }
  } else {
    report(body.status === "ok", "health status=ok", `status=${body.status}`);
    report(body.database === "up", "database reachable from the server", `database=${body.database}`);
    report(body.authTables?.ok === true, "auth tables exist (users/accounts/sessions)", JSON.stringify(body.authTables ?? null));
  }
} catch (err) {
  report(false, "GET /api/health readable", err.message);
}

// 4) Auth runtime answers without a session.
for (const [path, label] of [
  ["/api/auth/providers", "auth providers endpoint answers"],
  ["/api/auth/session", "auth session endpoint answers"],
]) {
  try {
    const res = await fetch(`${base}${path}`);
    report(res.status === 200, `GET ${path} → ${res.status}`, label);
  } catch (err) {
    report(false, `GET ${path}`, err.message);
  }
}

// 5) Signed-out redirects + 404 (sign-in path reachable, guards intact).
for (const [path, expected, label] of [
  ["/dashboard", 307, "dashboard redirects signed-out users (sign-in path)"],
  ["/definitely-not-a-route", 404, "404 for unknown routes"],
]) {
  try {
    const res = await fetch(`${base}${path}`, { redirect: "manual" });
    report(res.status === expected, `GET ${path} → ${res.status} (expected ${expected})`, label);
  } catch (err) {
    report(false, `GET ${path}`, err.message);
  }
}

console.log(
  `\n${failed === 0 ? "✅ deploy smoke passed" : `❌ ${failed} check(s) failed`}\n`,
);
process.exit(failed === 0 ? 0 : 1);
