// packages/ui/src/code.tsx
//
// Inline <code> styling helper for docs pages — keeps monospace chips
// consistent (font, padding, rounding) without repeating utility strings
// at every call site.
import { type JSX } from "react";

export function Code({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}): JSX.Element {
  return <code className={className}>{children}</code>;
}
