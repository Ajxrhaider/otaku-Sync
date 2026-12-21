// apps/web/src/app/settings/test-button.tsx
//
// Client component: "Test" button for one linked tracker. POSTs
// /api/credentials/test with { platform } and renders the verdict inline
// (no alert() — jarring on mobile, impossible to copy). Green = the stored
// token still authenticates; red = revoked/expired/unreachable, with the
// provider's generic reason.
"use client";

import { useState } from "react";

export function TestConnectionButton({ platform }: { platform: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const handleTest = async () => {
    // Double-press guard — the button also disables while in flight.
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/credentials/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setResult({
          ok: true,
          text: data.username
            ? `Token valid — authenticated as ${data.username}`
            : "Token valid",
        });
      } else if (res.status === 401) {
        setResult({ ok: false, text: "Session expired — sign in again." });
      } else if (res.status === 404) {
        setResult({
          ok: false,
          text: "Not connected — link this tracker first.",
        });
      } else {
        setResult({
          ok: false,
          text: data?.error ?? `Test failed (HTTP ${res.status}).`,
        });
      }
    } catch (err) {
      console.error("[TestConnectionButton] request failed:", err);
      setResult({ ok: false, text: "Network error — test not sent." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0 text-right">
      <button
        type="button"
        onClick={handleTest}
        disabled={busy}
        aria-label={`Test ${platform} connection`}
        className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 disabled:opacity-50 border border-gray-800 text-gray-300 px-4 py-2 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-indigo-400"
      >
        {busy ? "Testing…" : "Test"}
      </button>
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`text-xs mt-2 ${result.ok ? "text-emerald-400" : "text-red-400"}`}
        >
          {result.text}
        </p>
      )}
    </div>
  );
}
