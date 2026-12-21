// packages/ui/src/button.tsx
//
// Shared Button primitive from the design-system package (@repo/ui).
// "use client" because it renders interactive markup consumed by client
// components; className is merged by the caller so Tailwind utilities
// from the app win over component defaults.
"use client";

import { ReactNode } from "react";

interface ButtonProps {
  children: ReactNode;
  className?: string;
  appName: string;
}

export const Button = ({ children, className, appName }: ButtonProps) => {
  return (
    <button
      className={className}
      onClick={() => alert(`Hello from your ${appName} app!`)}
    >
      {children}
    </button>
  );
};
