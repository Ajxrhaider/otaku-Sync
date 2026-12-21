// apps/web/src/app/global-error.tsx
//
// ROOT error boundary (app-router convention). Catches failures inside the
// root layout itself — the one place app/error.tsx cannot reach, because
// that boundary renders INSIDE the layout. Must be a client component and
// must render <html>/<body> itself (it replaces the layout wholesale).
// Uses inline styles: the root layout (and its CSS import) is exactly what
// may have failed, so Tailwind classes cannot be assumed here.
"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Log server-side-adjacent detail to the browser console only; the UI
  // stays generic (never render raw stacks or env values).
  useEffect(() => {
    console.error("[Otaku Sync] global error:", error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1rem",
          background: "#030712",
          color: "#f3f4f6",
          fontFamily:
            "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
        }}
      >
        <div
          style={{
            maxWidth: "28rem",
            width: "100%",
            textAlign: "center",
            background: "#111827",
            border: "1px solid #1f2937",
            borderRadius: "1rem",
            padding: "2rem",
          }}
        >
          <p
            style={{
              fontSize: "3rem",
              fontWeight: 800,
              color: "#6366f1",
              margin: "0 0 .75rem",
            }}
          >
            500
          </p>
          <h1 style={{ fontSize: "1.25rem", margin: "0 0 .5rem" }}>
            The app failed to start
          </h1>
          <p
            style={{
              fontSize: ".9rem",
              color: "#9ca3af",
              margin: "0 0 1.5rem",
            }}
          >
            A root-level error interrupted rendering. Your data is safe — try
            again, or return to the home page.
          </p>
          <div
            style={{
              display: "flex",
              gap: ".75rem",
              justifyContent: "center",
              flexWrap: "wrap",
            }}
          >
            <button
              type="button"
              onClick={reset}
              style={{
                background: "#4f46e5",
                color: "#fff",
                fontWeight: 600,
                border: 0,
                borderRadius: ".5rem",
                padding: ".625rem 1.25rem",
                cursor: "pointer",
              }}
            >
              Try again
            </button>
            {/* Internal route → next/link (repo rule: plain <a> is only
                for routes that leave the origin, e.g. OAuth). */}
            <Link
              href="/"
              style={{
                background: "#1f2937",
                color: "#e5e7eb",
                fontWeight: 600,
                borderRadius: ".5rem",
                padding: ".625rem 1.25rem",
                textDecoration: "none",
              }}
            >
              Go home
            </Link>
          </div>
          {error.digest && (
            <p
              style={{
                fontSize: ".75rem",
                color: "#6b7280",
                marginTop: "1.25rem",
                fontFamily: "ui-monospace, monospace",
              }}
            >
              Ref: {error.digest}
            </p>
          )}
        </div>
      </body>
    </html>
  );
}
