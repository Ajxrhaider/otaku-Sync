// apps/web/src/app/settings/page.tsx
//
// Account settings — server component. Sections:
//   Account        — profile basics from the session (avatar, name, email)
//                    + the account's REAL sign-in methods (lib/sign-in-
//                    methods.ts; synthetic provider emails are hidden)
//   Linked trackers— live connection list with working Test + Disconnect
//                    buttons (POST /api/credentials/test verifies the stored
//                    token; DELETE /api/credentials unlinks, then refresh)
//   App            — health endpoint, docs, version
//   Setup status   — which provider keys this deployment has configured
//   Danger zone    — sign out
// Guarded the same way as /dashboard: no session → redirect to landing.
// (Note: a session WITHOUT user.id redirects to / — the landing page
// renders it instead of bouncing, so no redirect loop is possible.)
// Fully responsive: single column on phones, two-column grid from sm up.
import { auth, signOut } from "@/auth";
import { redirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { getConnectedTrackers } from "@/lib/trackers";
import {
  describeSignInMethods,
  getSignInProviders,
} from "@/lib/sign-in-methods";
import { APP_VERSION } from "@/lib/version";
import { SETUP_STATUS } from "@/lib/setup-status";
import { DisconnectButton } from "./disconnect-button";
import { TestConnectionButton } from "./test-button";

// Server action: invalidate the session and return to the landing page.
async function handleSignOut() {
  "use server";
  await signOut({ redirectTo: "/" });
}

export default async function SettingsPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/");
  }

  // Trackers (for the Linked list) + providers (for the Account line) in
  // one round trip — both soft-fail to empty on an unreachable database.
  const [trackers, providers] = await Promise.all([
    getConnectedTrackers(session.user.id),
    getSignInProviders(session.user.id),
  ]);
  const trackerNames: Record<string, string> = {
    anilist: "AniList",
    myanimelist: "MyAnimeList",
  };

  // The line under the display name: real sign-in methods from storage
  // (never the old hardcoded "Signed in via Google" — AniList/MAL
  // sign-ins exist since A0.0.13). null → the line is hidden.
  const signInLine = describeSignInMethods(providers);

  // Synthetic provider placeholders (`anilist-123@users.otaku-sync.local`)
  // are NOT mailboxes — show the honest fallback instead of an address no
  // one can receive mail at.
  const rawEmail = session.user?.email ?? null;
  const email =
    rawEmail && !rawEmail.endsWith("@users.otaku-sync.local") ? rawEmail : null;

  return (
    <div
      id="main"
      tabIndex={-1}
      className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8 outline-none"
    >
      <div className="max-w-3xl mx-auto">
        {/* ── Header ─────────────────────────────────────────────── */}
        <header className="flex flex-wrap justify-between items-center gap-4 border-b border-gray-800 pb-6 mb-6">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">
              Settings
            </h1>
            <p className="text-gray-400 mt-1 text-sm truncate">
              Manage your account and connected trackers
            </p>
          </div>
          <Link
            href="/dashboard"
            className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors"
          >
            ← Dashboard
          </Link>
        </header>

        {/* ── Account ────────────────────────────────────────────── */}
        <section className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6 shadow-xl shadow-black/20">
          <h2 className="text-lg font-semibold text-gray-200 mb-4">Account</h2>
          <div className="flex items-center gap-4">
            {session.user?.image ? (
              <Image
                src={session.user.image}
                alt="Your avatar"
                width={64}
                height={64}
                className="w-16 h-16 rounded-full border border-gray-700 bg-gray-950"
              />
            ) : (
              <div
                aria-hidden
                className="w-16 h-16 rounded-full bg-indigo-950 border border-indigo-800 flex items-center justify-center font-bold text-indigo-300"
              >
                {(session.user?.name ?? "U").charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="font-medium text-gray-100 truncate">
                {session.user?.name ?? "Unnamed user"}
              </p>
              <p className="text-sm text-gray-400 truncate">
                {email ?? "No email on file"}
              </p>
              {signInLine && (
                <p className="text-xs text-gray-500 mt-1">{signInLine}</p>
              )}
            </div>
          </div>
        </section>

        {/* ── Linked trackers ────────────────────────────────────── */}
        <section className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6 shadow-xl shadow-black/20">
          <h2 className="text-lg font-semibold text-gray-200 mb-1">
            Linked trackers
          </h2>
          <p className="text-sm text-gray-400 mb-4">
            Disconnecting removes stored tokens from this app — your tracker
            account itself is untouched.
          </p>

          {trackers.length === 0 ? (
            <p className="text-sm text-gray-500 bg-gray-950 border border-gray-800 rounded-lg p-4">
              No trackers linked yet. Connect one from the{" "}
              <Link
                href="/dashboard"
                className="text-indigo-400 hover:underline"
              >
                dashboard
              </Link>
              .
            </p>
          ) : (
            <ul className="space-y-3">
              {trackers.map((t) => (
                <li
                  key={t.platform}
                  className="flex flex-wrap items-center justify-between gap-3 bg-gray-950 border border-gray-800 rounded-lg p-4"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-gray-200">
                      {trackerNames[t.platform] ?? t.platform}
                    </p>
                    <p className="text-sm text-gray-400 truncate">
                      Connected as {t.username || "user"}
                    </p>
                  </div>
                  {/* Test verifies the stored token against the provider;
                      Disconnect unlinks — side by side on one row. */}
                  <div className="flex items-center gap-3">
                    <TestConnectionButton platform={t.platform} />
                    <DisconnectButton platform={t.platform} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ── App ────────────────────────────────────────────────── */}
        <section className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6 shadow-xl shadow-black/20">
          <h2 className="text-lg font-semibold text-gray-200 mb-4">App</h2>
          <dl className="text-sm space-y-2">
            <div className="flex justify-between gap-4">
              <dt className="text-gray-400">Version</dt>
              <dd className="text-gray-200 font-mono">{APP_VERSION}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-gray-400">System status</dt>
              <dd>
                <Link
                  href="/status"
                  className="text-indigo-400 hover:underline"
                >
                  /status
                </Link>
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-gray-400">Library &amp; hierarchy</dt>
              <dd>
                <Link
                  href="/library"
                  className="text-indigo-400 hover:underline"
                >
                  /library
                </Link>
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-gray-400">Service health</dt>
              <dd>
                <a
                  href="/api/health"
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-400 hover:underline"
                >
                  /api/health ↗
                </a>
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-gray-400">Documentation</dt>
              <dd>
                <a
                  href="https://github.com/Ajxrhaider/otaku-Sync#readme"
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-400 hover:underline"
                >
                  GitHub README ↗
                </a>
              </dd>
            </div>
          </dl>
        </section>

        {/* ── Setup status ───────────────────────────────────────── */}
        {/* What the operator still needs to register/configure — links
            to the README guide; shows no secret values, only presence. */}
        <section className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6 shadow-xl shadow-black/20">
          <h2 className="text-lg font-semibold text-gray-200 mb-1">
            Setup status
          </h2>
          <p className="text-sm text-gray-400 mb-4">
            Which provider credentials this deployment has. Missing one? Follow
            the{" "}
            <a
              href="https://github.com/Ajxrhaider/otaku-Sync#get-your-api-keys"
              target="_blank"
              rel="noreferrer"
              className="text-indigo-400 hover:underline"
            >
              Get your API keys ↗
            </a>{" "}
            guide, paste the values into <code>.env.local</code> (or Vercel env
            vars), then restart.
          </p>
          <ul className="space-y-2">
            {SETUP_STATUS.map((row) => (
              <li
                key={row.label}
                className="flex items-center justify-between gap-3 bg-gray-950 border border-gray-800 rounded-lg px-4 py-3 text-sm"
              >
                <span className="text-gray-300">{row.label}</span>
                <span
                  className={`flex items-center gap-2 font-semibold ${
                    row.ok ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`w-2 h-2 rounded-full ${
                      row.ok ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {row.ok ? "Configured" : "Not configured"}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* ── Danger zone ────────────────────────────────────────── */}
        <section className="bg-gray-900 border border-red-900/60 rounded-xl p-4 sm:p-6 shadow-xl shadow-black/20">
          <h2 className="text-lg font-semibold text-red-400 mb-1">
            Danger zone
          </h2>
          <p className="text-sm text-gray-400 mb-4">
            Signing out ends this session on this device.
          </p>
          <form action={handleSignOut}>
            <button
              type="submit"
              className="bg-red-950 hover:bg-red-900 border border-red-800 text-red-200 font-semibold px-5 py-2.5 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-red-400"
            >
              Sign out
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
