// apps/web/src/app/settings/loading.tsx
//
// Route-level loading skeleton for /settings (same pattern as the
// dashboard's). Shown while the server component resolves the session and
// linked trackers — mirrors the real layout (header + three cards) so
// there's no layout shift once data arrives. Pure CSS pulse, no JS.
export default function SettingsLoading() {
  return (
    <div
      className="min-h-screen bg-gray-950 text-gray-100 p-4 sm:p-6 lg:p-8"
      aria-busy
      aria-label="Loading settings"
    >
      <div className="max-w-3xl mx-auto animate-pulse">
        {/* Header placeholder */}
        <div className="flex flex-wrap justify-between items-center gap-4 border-b border-gray-800 pb-6 mb-6">
          <div className="space-y-2">
            <div className="h-8 bg-gray-800 w-40 rounded-lg" />
            <div className="h-4 bg-gray-900 w-56 rounded" />
          </div>
          <div className="h-10 bg-gray-900 w-32 rounded-lg" />
        </div>

        {/* Account card placeholder */}
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6">
          <div className="h-5 bg-gray-800 w-28 rounded mb-4" />
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-gray-800" />
            <div className="space-y-2">
              <div className="h-4 bg-gray-800 w-40 rounded" />
              <div className="h-3 bg-gray-900 w-52 rounded" />
            </div>
          </div>
        </div>

        {/* Linked trackers placeholder */}
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6">
          <div className="h-5 bg-gray-800 w-36 rounded mb-4" />
          <div className="space-y-3">
            <div className="h-16 bg-gray-950 border border-gray-800 rounded-lg" />
            <div className="h-16 bg-gray-950 border border-gray-800 rounded-lg" />
          </div>
        </div>

        {/* App + danger-zone placeholders */}
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-6 mb-6">
          <div className="h-5 bg-gray-800 w-20 rounded mb-4" />
          <div className="h-4 bg-gray-900 w-full rounded mb-2" />
          <div className="h-4 bg-gray-900 w-2/3 rounded" />
        </div>
        <div className="border border-red-900/60 rounded-xl p-4 sm:p-6">
          <div className="h-5 bg-red-950 w-28 rounded mb-4" />
          <div className="h-10 bg-red-950 w-28 rounded-lg" />
        </div>
      </div>
    </div>
  );
}
