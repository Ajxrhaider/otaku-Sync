// apps/web/src/app/error.tsx
//
// Route error boundary (app router). Any unhandled throw inside a page or
// its server components lands here instead of a bare 500 stack trace.
// Must be a client component — error boundaries run in the browser.
"use client";

import { useEffect } from "react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Log the real error to the browser console for debugging; the UI shows a
  // friendly message only (never raw stack traces or env values).
  useEffect(() => {
    console.error("[Otaku Sync] route error:", error);
  }, [error]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gray-950 text-gray-100 p-4">
      <div className="max-w-md w-full text-center bg-gray-900 border border-gray-800 rounded-2xl p-8 shadow-xl">
        <p className="text-5xl font-display font-extrabold text-indigo-500 mb-3">
          500
        </p>
        <h1 className="text-xl font-semibold mb-2">Something went sideways</h1>
        <p className="text-sm text-gray-400 mb-6">
          An unexpected error interrupted this page. Your data is safe — try
          again, or head back to the dashboard.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          {/* Retry re-renders the route (Next.js `reset`) */}
          <button
            type="button"
            onClick={reset}
            className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-5 py-2.5 rounded-lg transition-colors"
          >
            Try again
          </button>
          <a
            href="/dashboard"
            className="bg-gray-800 hover:bg-gray-700 text-gray-200 font-semibold px-5 py-2.5 rounded-lg transition-colors"
          >
            Back to dashboard
          </a>
        </div>
        {error.digest && (
          <p className="text-xs text-gray-600 mt-5 font-mono">
            Ref: {error.digest}
          </p>
        )}
      </div>
    </main>
  );
}
