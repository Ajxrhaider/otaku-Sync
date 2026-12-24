// apps/web/src/instrumentation.ts
//
// Runs ONCE when a Next.js server instance starts (dev boot and server
// runtime — NOT during `next build`). The single highest-value boot
// signal for this project: does THIS deployment's database actually
// have the Auth.js tables?
//
// Why here: a fresh clone with a filled-in .env.local boots cleanly and
// renders every page — the first visible failure only happens at
// sign-in, deep inside an Auth.js stack trace in the terminal. This
// probe prints ONE line at startup instead:
//
//   [boot] auth tables OK …
//   [boot] auth tables missing (users, …) — run: pnpm db:push
//   [boot] database unreachable — check DATABASE_URL …
//
// Contract: never throws, never blocks startup for more than ~4 s (the
// probe races a timeout so a hanging database cannot stall the server),
// and never prints env values — table names and statuses only.
export async function register(): Promise<void> {
  // Only the Node.js server has a database; the Edge runtime (if ever
  // wired up) has neither the Prisma client nor a useful place to log.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  if (!process.env.DATABASE_URL) {
    console.warn(
      "[boot] DATABASE_URL not set — sign-in and sync will be unavailable (copy apps/web/.env.example → .env.local)",
    );
    return;
  }

  try {
    // Relative import on purpose: instrumentation must not depend on
    // path-alias resolution working before the app graph is built.
    const { checkAuthTables, databaseTarget } =
      await import("./lib/auth-tables");

    // Redacted endpoint the pool actually points at — printed with every
    // failure so "server vs prisma db push connect differently" is
    // visible without opening .env.local (host:port/db/ssl only).
    const target = databaseTarget();
    const targetPart = target ? ` [target: ${target}]` : "";

    const runProbeOnce = () =>
      Promise.race([
        checkAuthTables(),
        new Promise<"timeout">((resolve) =>
          setTimeout(() => resolve("timeout"), 4_000),
        ),
      ]);

    // Transient resolver failures (getaddrinfo EAI_AGAIN — seen at boot
    // while the machine's DNS is still settling) heal within a second;
    // retry ONCE before declaring the database unreachable.
    let result = await runProbeOnce();
    const flaky =
      result === "timeout" || (result as { unreachable?: boolean }).unreachable;
    if (flaky) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      result = await runProbeOnce();
    }

    if (result === "timeout") {
      console.warn(
        `[boot] auth-tables probe timed out twice (4s each) — database may be unreachable${targetPart}; check DATABASE_URL in apps/web/.env.local`,
      );
      return;
    }

    if (result.unreachable) {
      const dnsHint =
        result.reason && /EAI_AGAIN|ENOTFOUND|getaddrinfo/.test(result.reason)
          ? " — DNS could not resolve the host (resolver problem: restart the router or set DNS to 1.1.1.1 / 8.8.8.8), not a password issue"
          : "";
      console.warn(
        `[boot] database unreachable${result.reason ? ` (${result.reason})` : ""}${targetPart} — check DATABASE_URL in apps/web/.env.local (host reachable? password? sslmode)${dnsHint}`,
      );
    } else if (!result.ok) {
      console.warn(
        `[boot] auth tables missing (${result.missing.join(", ")}) — run: pnpm db:push  (creates users, accounts, sessions, verification_token)`,
      );
    } else {
      console.log(
        "[boot] auth tables OK (users, accounts, sessions, verification_token)",
      );
    }
  } catch (err) {
    // A probe failure must never keep the server from starting.
    console.warn(
      `[boot] auth-tables probe failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
