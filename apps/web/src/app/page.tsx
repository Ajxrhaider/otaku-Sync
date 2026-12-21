// apps/web/src/app/page.tsx
//
// Public landing page. Signed-out visitors see the product pitch and the
// Google sign-in button; anyone with an active session is bounced straight
// to /dashboard so the page doubles as a clean entry point for the app.
import { signIn, auth } from "@/auth";
import { redirect } from "next/navigation";
import Link from "next/link";

// Feature highlights rendered on the landing card. Kept as data so copy
// changes never touch markup structure.
const FEATURES = [
  {
    title: "Ten trackers, one hub",
    body: "AniList, MyAnimeList, Kitsu, Simkl, Shikimori, and more — connect them once and keep them in step.",
  },
  {
    title: "Offline-first",
    body: "Log episodes and chapters from your phone or desktop without a connection; changes reconcile by timestamp when you're back online.",
  },
  {
    title: "Conflict-safe",
    body: "Per-field merge rules mean a chapter update on mobile never clobbers an episode update on desktop.",
  },
] as const;

export default async function Home({
  searchParams,
}: {
  // Next 15+ exposes searchParams as a Promise in server components.
  searchParams: Promise<{ from?: string }>;
}) {
  const session = await auth();
  const { from } = await searchParams;

  // Bounce to the dashboard ONLY on a complete session (id present).
  // Two loop-breakers (production saw ERR_TOO_MANY_REDIRECTS at
  // /dashboard when these were missing):
  //   1. a session WITHOUT user.id renders this page instead of bouncing;
  //   2. when we just arrived from the dashboard (?from=dashboard), never
  //      bounce back — the pair of redirects is the cycle itself.
  if (session?.user?.id && from !== "dashboard") {
    redirect("/dashboard");
  }

  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center justify-center bg-gray-950 text-gray-100 p-4"
    >
      <div className="text-center max-w-md w-full bg-gray-900 border border-gray-800 p-6 sm:p-8 rounded-2xl shadow-xl">
        {/* Brand wordmark — indigo gradient per the design system */}
        <h1 className="text-4xl font-display font-extrabold tracking-tight bg-gradient-to-r from-indigo-500 to-indigo-400 bg-clip-text text-transparent mb-2">
          Otaku Sync
        </h1>
        <p className="text-gray-400 text-sm mb-8">
          Synchronize your anime watching and manga reading progress across
          every platform seamlessly.
        </p>

        {/* Feature highlights — quick value prop above the fold */}
        <ul className="space-y-3 text-left mb-8">
          {FEATURES.map((feature) => (
            <li
              key={feature.title}
              className="flex gap-3 items-start bg-gray-950/60 border border-gray-800 rounded-lg p-3"
            >
              {/* Accent dot — emerald is the design-system accent color */}
              <span
                aria-hidden
                className="mt-1.5 w-2 h-2 rounded-full bg-emerald-500 shrink-0"
              />
              <span>
                <span className="block text-sm font-semibold text-gray-200">
                  {feature.title}
                </span>
                <span className="block text-xs text-gray-500 mt-0.5">
                  {feature.body}
                </span>
              </span>
            </li>
          ))}
        </ul>

        {/* Google sign-in — server action, redirects straight into NextAuth.
            Rendered only when the provider keys exist: with an unconfigured
            provider Auth.js answers 500 on /api/auth/signin/google, so a
            fresh clone shows a disabled button + setup hint instead of a
            button that errors. */}
        {process.env.AUTH_GOOGLE_ID ? (
          <form
            action={async () => {
              "use server";
              await signIn("google");
            }}
          >
            <button
              type="submit"
              className="w-full flex items-center justify-center space-x-2 bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white font-semibold px-6 py-3 rounded-xl transition-all shadow-lg shadow-indigo-900/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-900"
            >
              <span>Sign in with Google</span>
            </button>
          </form>
        ) : (
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="w-full flex items-center justify-center space-x-2 bg-gray-800 text-gray-500 font-semibold px-6 py-3 rounded-xl border border-gray-700 cursor-not-allowed"
          >
            <span>Sign in with Google</span>
          </button>
        )}

        {/* First-run guidance: sign-in is unavailable without Google keys.
            Server-side env read — booleans only, nothing secret escapes. */}
        {!process.env.AUTH_GOOGLE_ID && (
          <p className="mt-4 text-xs leading-relaxed bg-amber-950/50 border border-amber-900 text-amber-300 rounded-lg px-3 py-2">
            Google sign-in isn&apos;t configured on this deployment yet — follow
            the &quot;Get your API keys&quot; guide in the docs, then set{" "}
            <code className="font-mono">AUTH_GOOGLE_ID</code>/
            <code className="font-mono">AUTH_GOOGLE_SECRET</code>.
          </p>
        )}

        <p className="text-xs text-gray-600 mt-4">
          Free and open source · Works on desktop and mobile viewports
        </p>
      </div>

      {/* Footer — quiet utility links (internal routes → Next Link) */}
      <footer className="mt-8 text-xs text-gray-600 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <Link href="/status" className="hover:text-gray-400 transition-colors">
          Status
        </Link>
        <span aria-hidden>·</span>
        <a
          href="https://github.com/Ajxrhaider/otaku-Sync#readme"
          target="_blank"
          rel="noreferrer"
          className="hover:text-gray-400 transition-colors"
        >
          Docs
        </a>
        <span aria-hidden>·</span>
        <a
          href="https://github.com/Ajxrhaider/otaku-Sync"
          target="_blank"
          rel="noreferrer"
          className="hover:text-gray-400 transition-colors"
        >
          GitHub
        </a>
        <span aria-hidden>·</span>
        <span>AniList · MyAnimeList · Kitsu · Simkl · Shikimori</span>
      </footer>
    </main>
  );
}
