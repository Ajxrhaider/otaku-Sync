// apps/web/src/app/dashboard/loading.tsx
//
// Route-level loading skeleton for /dashboard (app-router convention).
// Shown while the server component resolves tracker links, history, and
// the queue snapshot — mirrors the real layout so there's no layout shift
// once data arrives. Pure CSS animation (animate-pulse), no JS.
export default function DashboardLoading() {
  return (
    <div
      className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8"
      aria-busy
      aria-label="Loading dashboard"
    >
      <div className="max-w-4xl mx-auto animate-pulse">
        {/* Header placeholder */}
        <div className="flex flex-wrap justify-between items-center gap-4 border-b border-gray-800 pb-6 mb-6 sm:mb-8">
          <div className="space-y-2">
            <div className="h-8 bg-gray-800 w-64 rounded-lg" />
            <div className="h-4 bg-gray-900 w-40 rounded" />
          </div>
          <div className="flex items-center gap-3">
            <div className="h-10 bg-gray-900 w-24 rounded-lg" />
            <div className="h-12 w-12 rounded-full bg-gray-900" />
          </div>
        </div>

        {/* Tracker cards placeholder */}
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6">
          <div className="h-6 bg-gray-800 w-40 rounded mb-4" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="h-20 bg-gray-950 border border-gray-800 rounded-lg" />
            <div className="h-20 bg-gray-950 border border-gray-800 rounded-lg" />
          </div>
        </div>

        {/* Activity feed placeholder */}
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6">
          <div className="h-6 bg-gray-800 w-48 rounded mb-4" />
          <div className="space-y-3">
            <div className="h-14 bg-gray-950 border border-gray-800 rounded-lg" />
            <div className="h-14 bg-gray-950 border border-gray-800 rounded-lg" />
            <div className="h-14 bg-gray-950 border border-gray-800 rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}
