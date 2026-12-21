// apps/web/src/components/kitsu-connect-form.tsx
//
// "Continue with Kitsu" — the credential form Kitsu requires because it
// has NO browser authorization flow (see lib/kitsu.ts: password grant
// only). Rendered on the landing page (sign-in) and the dashboard
// tracker card (link), always available — Kitsu needs zero API keys.
//
// Transport is a plain HTML <form method="post"> to /api/connect/kitsu:
// the route answers with a 303 redirect (success → /dashboard with the
// connected banner, failure → ?connectError=kitsu), so submission works
// without JavaScript. The reveal is a native <details>/<summary> for the
// same reason — the inputs are in the SSR HTML and the toggle is the
// browser's own, so the whole flow survives with JS disabled (React only
// upgrades the open/closed label once hydrated).
//
// Transparency is deliberate: the disclosure line tells the user exactly
// what happens to their credentials (exchanged server-side for a token,
// password never stored) because a password box on a third-party domain
// would otherwise look like phishing. Self-hosted deployments make this
// the honest trade for a provider that offers no consent screen.
"use client";

import { useState, type SyntheticEvent } from "react";

type Variant = "landing" | "dashboard";

interface KitsuConnectFormProps {
  /** Landing = full-width hero button; dashboard = compact card button. */
  variant: Variant;
  /** Extra classes for the collapsed <summary> trigger (landing passes btnBase). */
  triggerClassName?: string;
}

const TRIGGER_BASE =
  "font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:scale-[0.99] cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden";

export function KitsuConnectForm({
  variant,
  triggerClassName = "",
}: KitsuConnectFormProps) {
  const [open, setOpen] = useState(false);

  const isLanding = variant === "landing";
  const trigger = isLanding
    ? `${TRIGGER_BASE} ${triggerClassName || "w-full flex items-center justify-center px-6 py-3 rounded-xl shadow-lg focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-gray-900 bg-rose-600 hover:bg-rose-500 text-white shadow-rose-900/30 active:scale-[0.99]"}`
    : `${TRIGGER_BASE} text-sm bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white px-5 py-2 rounded-lg shadow-md focus-visible:ring-2 focus-visible:ring-rose-400 shrink-0`;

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
            {isLanding ? "Continue with Kitsu" : "Connect"}
          </span>
          <span className={open ? undefined : "hidden"}>
            {isLanding ? "Close Kitsu sign-in" : "Cancel"}
          </span>
        </summary>

        <form
          method="post"
          action="/api/connect/kitsu"
          className={`space-y-2 text-left ${isLanding ? "mt-3 w-full" : "mt-3 w-64"}`}
        >
          <label className="block">
            <span className="block text-xs font-medium text-gray-400 mb-1">
              Kitsu email or username
            </span>
            <input
              type="text"
              name="username"
              required
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="you@example.com or your-slug"
              className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100 placeholder-gray-600 focus:border-rose-500 focus:outline-none focus:ring-1 focus:ring-rose-500"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-gray-400 mb-1">
              Kitsu password
            </span>
            <input
              type="password"
              name="password"
              required
              autoComplete="current-password"
              placeholder="••••••••"
              className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100 placeholder-gray-600 focus:border-rose-500 focus:outline-none focus:ring-1 focus:ring-rose-500"
            />
          </label>

          {/* Transparency: Kitsu has no consent screen, so say exactly
              what happens to the password instead of implying an OAuth
              redirect that doesn't exist. */}
          <p className="text-[11px] leading-relaxed text-gray-500">
            Kitsu has no consent screen — this server exchanges your credentials
            for a Kitsu token directly and{" "}
            <span className="text-gray-400">never stores your password</span>.
            Only the token is saved (to link/refresh your list).
          </p>

          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-lg bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white text-sm font-semibold px-4 py-2 transition-colors focus-visible:ring-2 focus-visible:ring-rose-400 focus:outline-none"
            >
              {isLanding ? "Sign in with Kitsu" : "Link Kitsu account"}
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
