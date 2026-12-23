#!/usr/bin/env node
// scripts/db-doctor.mjs — one-command database connectivity bisect
// (run: `pnpm db:doctor`). Uses only Node built-ins — no dependencies.
//
// Why this exists: a real outage showed `prisma db push` (Rust engine,
// bundled CA roots) connecting to Neon perfectly while the Next.js
// server (Node: pg + system OpenSSL) failed with an error whose
// `message` was EMPTY — so logs said only "Invalid … invocation:" and
// even a cause-walking shortReason had nothing to extract. The failure
// class lives somewhere between DNS, TCP, TLS verification and IPv6,
// and this script walks that ladder step by step:
//
//   1. URL       — redacted summary of what would be dialed
//                  (host:port/db/sslmode — NEVER user/password)
//   2. DNS       — A/AAAA records the OS resolver returns
//   3. TCP       — plain socket connect (transport layer)
//   4. TLS       — handshake WITH certificate verification (what pg does
//                  with sslmode=require, which modern pg treats as
//                  verify-full)
//   5. TLS no-verify — same handshake skipping verification: splits
//                  "certificate/CA problem" from "transport problem"
//   6. TLS IPv4  — same as (4) but forced family:4: splits "broken
//                  IPv6 route" (classic empty-message AggregateError)
//                  from a real TLS failure
//
// The ladder caught a real outage in this shape: IPv6 → ENETUNREACH,
// the default dual-stack path → ETIMEDOUT on every address, while a
// forced-IPv4 handshake completed with TLSv1.3 and a trusted cert —
// i.e. the network is fine and Node's multi-family race is what fails
// (Rust's engine never takes that path, which is why `prisma db push`
// worked while every JS connection died). The verdict names the fix.
//
// Each failure prints name/code/message/reason/verifyError/nested
// errors/stack head — everything an empty `message` usually hides.
// A verdict block maps the outcome pattern to the likely fix.
//
// Exit code: 0 when the verified TLS handshake succeeds (the criterion
// the app actually needs), 1 otherwise — scriptable.

import { readFileSync, existsSync } from "node:fs";
import { connect as netConnect, isIP } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { lookup } from "node:dns";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONNECT_TIMEOUT_MS = 10_000; // retransmit headroom on long RTT paths

// ── 1. URL discovery (same precedence the app uses) ─────────────────
function loadUrl() {
  if (process.env.DATABASE_URL) {
    return { url: process.env.DATABASE_URL, src: "shell env (DATABASE_URL)" };
  }
  const file = path.join(ROOT, "apps/web", ".env.local");
  if (existsSync(file)) {
    const m = readFileSync(file, "utf8").match(/^\s*DATABASE_URL\s*=\s*(.+)$/m);
    if (m) {
      return {
        url: m[1].trim().replace(/^['"]|['"]$/g, ""),
        src: "apps/web/.env.local",
      };
    }
  }
  return null;
}

/** host:port, db, sslmode — never user, never password, never the raw URL. */
function redact(url) {
  try {
    const u = new URL(url);
    const port = u.port || "5432";
    const db = u.pathname.replace(/^\//, "");
    const ssl = u.searchParams.get("sslmode");
    return {
      host: u.hostname,
      port: Number(port),
      portSource: u.port ? "from URL" : "default (URL has no port)",
      summary: [`${u.hostname}:${port}`, db && `db=${db}`, ssl && `sslmode=${ssl}`]
        .filter(Boolean)
        .join(" "),
      sslmode: ssl || "(unset — pg then uses its own default)",
    };
  } catch (err) {
    return { error: `unparseable DATABASE_URL: ${err.message}` };
  }
}

// ── Error forensics: everything EXCEPT the usually-empty message ────
function describe(err) {
  if (!err) return null;
  const nested = Array.isArray(err.errors)
    ? err.errors.map((e) => ({ code: e.code, message: e.message }))
    : undefined;
  const stack = typeof err.stack === "string" ? err.stack.split("\n").slice(1, 3) : undefined;
  return {
    name: err.name,
    code: err.code,
    message: err.message || "(EMPTY MESSAGE — see code/reason/nested)",
    reason: err.reason, // OpenSSL reason string, when present
    verifyError: err.verifyError?.message, // cert verification detail
    nested, // AggregateError per-address failures
    stack,
  };
}

const fail = (err) => ({ ok: false, error: describe(err) });
const ok = (extra = {}) => ({ ok: true, ...extra });

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(
        () => reject(Object.assign(new Error(`${label} timed out after ${ms}ms`), { code: "ETIMEDOUT" })),
        ms,
      ),
    ),
  ]);
}

// ── 2. DNS ──────────────────────────────────────────────────────────
function dnsProbe(host) {
  return withTimeout(
    new Promise((resolve) => {
      lookup(host, { all: true }, (err, addrs) => {
        if (err) return resolve(fail(err));
        resolve(ok({ addrs }));
      });
    }),
    CONNECT_TIMEOUT_MS,
    "dns",
  );
}

// ── 3. TCP ──────────────────────────────────────────────────────────
function tcpProbe(host, port, family) {
  return withTimeout(
    new Promise((resolve) => {
      const socket = netConnect({ host, port, ...(family ? { family } : {}) });
      socket.setTimeout(CONNECT_TIMEOUT_MS, () => {
        socket.destroy();
        resolve(fail(Object.assign(new Error("TCP connect timed out"), { code: "ETIMEDOUT" })));
      });
      socket.once("connect", () => {
        socket.end();
        resolve(ok());
      });
      socket.once("error", (err) => resolve(fail(err)));
    }),
    CONNECT_TIMEOUT_MS + 1_000,
    "tcp",
  );
}

// ── 4–6. TLS variants ───────────────────────────────────────────────
function tlsProbe(host, port, { rejectUnauthorized = true, family } = {}) {
  return withTimeout(
    new Promise((resolve) => {
      const socket = tlsConnect(
        {
          host,
          port,
          // RFC 6066: SNI is a hostname thing — never send an IP (Node
          // deprecates it and it would be meaningless anyway).
          ...(isIP(host) ? {} : { servername: host }),
          rejectUnauthorized,
          ...(family ? { family } : {}),
        },
        () => {
          const cert = socket.getPeerCertificate();
          resolve(
            ok({
              protocol: socket.getProtocol(),
              cipher: socket.getCipher()?.name,
              validTo: cert?.valid_to,
            }),
          );
          socket.end();
        },
      );
      socket.setTimeout(CONNECT_TIMEOUT_MS, () => {
        socket.destroy();
        resolve(fail(Object.assign(new Error("TLS handshake timed out"), { code: "ETIMEDOUT" })));
      });
      socket.once("error", (err) => resolve(fail(err)));
    }),
    CONNECT_TIMEOUT_MS + 1_000,
    "tls",
  );
}

// ── Reporting ───────────────────────────────────────────────────────
const line = (s = "") => console.log(s);
function reportStep(n, title, result) {
  if (result.ok) {
    const extra = result.addrs
      ? ` → ${result.addrs.map((a) => `${a.address}(${a.family === 6 ? "AAAA" : "A"})`).join(", ")}`
      : result.protocol
        ? ` → ${result.protocol}${result.cipher ? ` / ${result.cipher}` : ""}${result.validTo ? ` / cert valid to ${result.validTo}` : ""}`
        : "";
    line(`  ${n}. ${title}: OK${extra}`);
  } else {
    line(`  ${n}. ${title}: FAIL`);
    line(`     ${JSON.stringify(result.error)}`);
  }
}

function verdict({ tcp, tcpIpv4, tls, tlsNoVerify, tlsIpv4 }) {
  line("");
  line("── Verdict ──────────────────────────────────────────────");
  if (tls.ok) {
    line("  ✓ TLS with verification succeeds — transport, DNS, TLS and CA");
    line("    store are all fine from Node. If the app still cannot connect,");
    line("    the failure is above this layer (pg auth/sslmode negotiation):");
    line("    run `pnpm db:push` and paste its output.");
    return true;
  }
  // Forced IPv4 works but the default path does not → the network is
  // proven fine (TLSv1.3 + trusted cert over solo IPv4); Node's
  // multi-family race is the broken layer. Checked BEFORE the generic
  // "nothing listening" verdict — that message would contradict step 6.
  if ((tcpIpv4.ok || tlsIpv4.ok) && (!tcp.ok || !tls.ok)) {
    line("  ✗ Default dual-stack connect path fails (IPv6 unreachable and/or");
    line("    the multi-family race timing out) while FORCED IPv4 works —");
    line("    step 6 proved the endpoint is healthy (TLSv1.3, trusted cert).");
    line("    This is the failure that kills every JS/pg connection while");
    line("    Rust's `prisma db push` succeeds. Fix — run the dev server with:");
    line('      NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection" pnpm dev');
    line("    (the repo's dev/start scripts already set both flags as of");
    line("    A0.0.36 — plain `pnpm dev` after git pull).");
    return false;
  }
  if (!tcp.ok && !tcpIpv4.ok) {
    line("  ✗ TCP connect failed on BOTH the default and forced-IPv4 paths —");
    line("    nothing is reachable at host:port from this machine. Check the");
    line("    port (Neon pooler = 6543, direct = 5432; a URL without a port");
    line("    means 5432), any firewall/VPN, and the host in DATABASE_URL.");
    return false;
  }
  if (!tls.ok && tlsNoVerify.ok) {
    line("  ✗ Handshake fails ONLY with verification on → certificate");
    line("    verification problem (system CA store missing/stale, or a");
    line("    TLS-intercepting proxy). Fixes: sudo update-ca-certificates");
    line("    (Debian/Ubuntu) or sudo update-ca-trust extract (Fedora), or");
    line("    point Node at the right roots: NODE_EXTRA_CA_CERTS=/path/ca.pem");
    return false;
  }
  if (!tls.ok && tlsIpv4.ok) {
    line("  ✗ Default (dual-stack) handshake fails but forced IPv4 works →");
    line("    broken IPv6 route on this network — the classic source of");
    line("    empty-message AggregateError. Run the server with:");
    line("      NODE_OPTIONS=--dns-result-order=ipv4first pnpm dev");
    return false;
  }
  line("  ✗ TLS fails in every variant — dump above has name/code/reason;");
  line("    that JSON is the diagnosis (paste it into the chat).");
  return false;
}

// ── Main ────────────────────────────────────────────────────────────
async function main() {
  line("🧪 Otaku Sync DB doctor");
  line("");

  const loaded = loadUrl();
  if (!loaded) {
    line("  ✗ No DATABASE_URL found (shell env or apps/web/.env.local).");
    line("    Copy apps/web/.env.example → apps/web/.env.local and fill it in.");
    process.exit(1);
  }
  const target = redact(loaded.url);
  if (target.error) {
    line(`  ✗ ${target.error}`);
    process.exit(1);
  }
  line(`  Source : ${loaded.src}`);
  line(`  Target : ${target.summary}`);
  line(`  Port   : ${target.port} (${target.portSource})`);
  line(`  SSL    : ${target.sslmode}`);
  line("");

  const dns = await dnsProbe(target.host);
  reportStep(1, `DNS ${target.host}`, dns);

  const tcp = await tcpProbe(target.host, target.port);
  reportStep(2, `TCP ${target.host}:${target.port} (default dual-stack)`, tcp);

  // Forced-IPv4 TCP: the single most decisive split — if this works
  // while (2) fails, the network is fine and Node's multi-family race
  // is the broken layer.
  const tcpIpv4 = await tcpProbe(target.host, target.port, 4);
  reportStep(3, "TCP family:4 (forced IPv4)", tcpIpv4);

  // Without a TCP path the TLS steps would just repeat the same
  // failure — still run the no-verify variant: it is the cheapest
  // confirmation that nothing is listening.
  const tls = await tlsProbe(target.host, target.port);
  reportStep(4, "TLS (verify ON — what pg does)", tls);

  const tlsNoVerify = await tlsProbe(target.host, target.port, {
    rejectUnauthorized: false,
  });
  reportStep(5, "TLS (verify OFF — cert-layer split)", tlsNoVerify);

  const tlsIpv4 = await tlsProbe(target.host, target.port, { family: 4 });
  reportStep(6, "TLS (verify ON, family:4 — IPv6 split)", tlsIpv4);

  const healthy = verdict({ tcp, tcpIpv4, tls, tlsNoVerify, tlsIpv4 });
  line("");
  line(healthy ? "Next: pnpm db:push" : "Next: fix the verdict above, then re-run pnpm db:doctor");
  process.exit(healthy ? 0 : 1);
}

main().catch((err) => {
  console.error("db:doctor crashed:", describe(err));
  process.exit(1);
});
