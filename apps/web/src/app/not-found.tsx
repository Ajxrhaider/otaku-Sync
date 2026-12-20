// apps/web/src/app/not-found.tsx
//
// 404 page for unknown routes (app router convention).
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gray-950 text-gray-100 p-4">
      <div className="max-w-md w-full text-center bg-gray-900 border border-gray-800 rounded-2xl p-8 shadow-xl">
        <p className="text-5xl font-display font-extrabold text-indigo-500 mb-3">
          404
        </p>
        <h1 className="text-xl font-semibold mb-2">Page not found</h1>
        <p className="text-sm text-gray-400 mb-6">
          This route doesn&apos;t exist — the link may be outdated, or the page
          moved.
        </p>
        {/* Internal navigation: plain Next Link (no OAuth redirect here, so
            the RSC payload fetch is safe — the plain-<a> rule only applies
            to routes that leave the origin, e.g. /api/connect/*). */}
        <Link
          href="/"
          className="inline-block bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-5 py-2.5 rounded-lg transition-colors"
        >
          Back home
        </Link>
      </div>
    </main>
  );
}
