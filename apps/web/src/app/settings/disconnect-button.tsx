// apps/web/src/app/settings/disconnect-button.tsx
//
// Client component: Disconnect button for one linked tracker. Calls
// DELETE /api/credentials with { platform }, surfaces success/failure
// inline (no alert()), then refreshes the server-rendered list via
// router.refresh() so the row disappears without a full reload.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function DisconnectButton({ platform }: { platform: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDisconnect = async () => {
    // Double-press guard — the button also disables while in flight.
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/credentials", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        // Server component re-reads storage on refresh → row is gone.
        router.refresh();
      } else if (res.status === 401) {
        setError("Session expired — sign in again.");
      } else {
        setError(data?.error ?? `Unlink failed (HTTP ${res.status}).`);
      }
    } catch (err) {
      console.error("[DisconnectButton] request failed:", err);
      setError("Network error — not disconnected.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0">
      <button
        type="button"
        onClick={handleDisconnect}
        disabled={busy}
        aria-label={`Disconnect ${platform}`}
        className="text-sm font-semibold bg-gray-900 hover:bg-red-950 hover:border-red-800 disabled:opacity-50 border border-gray-800 text-gray-300 hover:text-red-200 px-4 py-2 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-red-400"
      >
        {busy ? "Disconnecting…" : "Disconnect"}
      </button>
      {error && (
        <p role="alert" className="text-xs text-red-400 mt-2 text-right">
          {error}
        </p>
      )}
    </div>
  );
}
