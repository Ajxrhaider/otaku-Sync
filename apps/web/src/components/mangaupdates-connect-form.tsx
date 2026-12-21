// apps/web/src/components/mangaupdates-connect-form.tsx
//
// "Continue with MangaUpdates" — the credential form MangaUpdates
// requires because it has NO browser authorization and NO OAuth client
// registration (see lib/mangaupdates.ts: PUT /account/login mints the
// session JWT). Rendered on the landing page (sign-in) and the
// dashboard tracker card (link), always available — MangaUpdates needs
// zero API keys.
//
// Transport is a plain HTML <form method="post"> to
// /api/connect/mangaupdates: the route answers with a 303 redirect
// (success → /dashboard with the connected banner, failure →
// ?connectError=mangaupdates), so submission works without JavaScript.
// The reveal is a native <details>/<summary> for the same reason — the
// inputs are in the SSR HTML and the toggle is the browser's own, so
// the whole flow survives with JS disabled (React only upgrades the
// open/closed label once hydrated).
//
// Transparency is deliberate (same rationale as the Kitsu form): a
// password box on a third-party domain would look like phishing, so
// the disclosure says exactly what happens — exchanged server-side for
// a session token, password never stored — PLUS MangaUpdates' single
// shared-session caveat: signing out of the MU website invalidates
// this token (reconnect here), and we never call the API's logout
// (which would kick the member out of their browser session).
"use client";

import { useState, type SyntheticEvent } from "react";

type Variant = "landing" | "dashboard";

interface MangaupdatesConnectFormProps {
  /** Landing = full-width hero button; dashboard = compact card button. */
  variant: Variant;
  /** Extra classes for the collapsed <summary> trigger (landing passes btnBase). */
  triggerClassName?: string;
}

const TRIGGER_BASE =
  "font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:scale-[0.99] cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden";

export function MangaupdatesConnectForm({
  variant,
  triggerClassName = "",
}: MangaupdatesConnectFormProps) {
  const [open, setOpen] = useState(false);

  const isLanding = variant === "landing";
  const trigger = isLanding
    ? `${TRIGGER_BASE} ${triggerClassName || "w-full flex items-center justify-center px-6 py-3 rounded-xl shadow-lg focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-gray-900 bg-orange-600 hover:bg-orange-500 text-white shadow-orange-900/30 active:scale-[0.99]"}`
    : `${TRIGGER_BASE} text-sm bg-orange-600 hover:bg-orange-500 active:bg-orange-700 text-white px-5 py-2 rounded-lg shadow-md focus-visible:ring-2 focus-visible:ring-orange-400 shrink-0`;

  // Controlled <details>: the browser toggles natively (no-JS path), and
  // onToggle keeps React state in sync so the label swap stays accurate.
  const handleToggle = (event: SyntheticEvent<HTMLDetailsElement>) =>
    setOpen(event.currentTarget.open);

  return (
    <div className={isLanding ? "w-full" : "shrink-0"}>
      <details open={open} onToggle={handleToggle} className="group">
        <summary className={trigger}>
          {/* Label swap degrades gracefully without JS (the static first
              label simply stays visible while the panel is open). */}
          <span className={open ? "hidden" : undefined}>
            {isLanding ? "Continue with MangaUpdates" : "Connect"}
          </span>
          <span className={open ? undefined : "hidden"}>
            {isLanding ? "Close MangaUpdates sign-in" : "Cancel"}
          </span>
        </summary>

        <form
          method="post"
          action="/api/connect/mangaupdates"
          className={`space-y-2 text-left ${isLanding ? "mt-3 w-full" : "mt-3 w-64"}`}
        >
          <label className="block">
            <span className="block text-xs font-medium text-gray-400 mb-1">
              MangaUpdates username
            </span>
            <input
              type="text"
              name="username"
              required
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="your-mu-username"
              className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100 placeholder-gray-600 focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-gray-400 mb-1">
              MangaUpdates password
            </span>
            <input
              type="password"
              name="password"
              required
              autoComplete="current-password"
              placeholder="••••••••"
              className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100 placeholder-gray-600 focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
            />
          </label>

          {/* Transparency: MU has no consent screen and one shared
              session — say exactly what happens to the password and to
              the member's website session instead of implying an OAuth
              redirect that doesn't exist. */}
          <p className="text-[11px] leading-relaxed text-gray-500">
            MangaUpdates has no consent screen — this server exchanges your
            credentials for a session token directly and{" "}
            <span className="text-gray-400">never stores your password</span>.
            The token shares your browser session: signing out of the
            MangaUpdates website disconnects this app (reconnect here to fix
            it), and we never sign you out.
          </p>

          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-lg bg-orange-600 hover:bg-orange-500 active:bg-orange-700 text-white text-sm font-semibold px-4 py-2 transition-colors focus-visible:ring-2 focus-visible:ring-orange-400 focus:outline-none"
            >
              {isLanding
                ? "Sign in with MangaUpdates"
                : "Link MangaUpdates account"}
            </button>
            {/* With JS this closes the panel; without JS it is a harmless
                no-op (the summary toggle still works). */}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg border border-gray-700 bg-gray-900 hover:bg-gray-800 text-gray-300 text-sm font-semibold px-4 py-2 transition-colors"
            >
              Cancel
            </button>
          </div>
        </form>
      </details>
    </div>
  );
}
