#!/usr/bin/env node
// deploy/passenger.cjs — cPanel/Passenger startup adapter for Otaku Sync.
//
// cPanel "Setup Node.js App" runs this file as the application entry
// (application root = repo checkout, startup file = deploy/passenger.cjs).
// The real server is Next's standalone bundle that `pnpm build` emits
// (next.config: output: "standalone"):
//
//   apps/web/.next/standalone/apps/web/server.js
//     — self-contained: pruned node_modules, bundled workspace packages,
//       `dir = __dirname`, `process.chdir(__dirname)`, reads PORT and
//       HOSTNAME and listens immediately when required. Assets are
//       served from <that dir>/.next/static and <that dir>/public —
//       deploy/build.sh copies both into place after every build.
//
// This adapter only normalizes the environment Passenger provides:
//   PORT     — Passenger/cPanel assigns the app's port (the Node app
//              form displays it). Default 3000 keeps a manual
//              `node deploy/passenger.cjs` run working.
//   HOSTNAME — Next standalone binds process.env.HOSTNAME. Some login
//              shells export a MACHINE hostname that would make the
//              bind fail; pin to all interfaces — Passenger connects
//              to us on 127.0.0.1:PORT regardless.
//   NODE_ENV — production (Passenger normally sets it; belt and braces
//              so headers/HSTS/env-loading are production-mode even
//              when started by hand).
//
// If the standalone bundle is missing, the require below throws a
// MODULE_NOT_FOUND naming the exact path — that is intentional and
// actionable: run `bash deploy/build.sh` first.
"use strict";

const path = require("node:path");

process.env.NODE_ENV = process.env.NODE_ENV || "production";
process.env.PORT = process.env.PORT || "3000";
process.env.HOSTNAME = "0.0.0.0";

const standalone = path.join(
  __dirname,
  "..",
  "apps",
  "web",
  ".next",
  "standalone",
  "apps",
  "web",
  "server.js",
);

console.log(
  `[passenger] otaku-sync standalone → port ${process.env.PORT} (node ${process.version})`,
);

require(standalone);
