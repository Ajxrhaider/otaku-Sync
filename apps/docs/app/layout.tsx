// apps/docs/app/layout.tsx
//
// Root layout for the Otaku Sync documentation site. Uses locally bundled
// Geist woff files (no network fetch at build time — deliberately chosen
// over next/font/google so docs builds work offline).
import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-geist-sans",
});
const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
});

// Real site metadata (replaces the create-next-app placeholder).
export const metadata: Metadata = {
  title: {
    default: "Otaku Sync Docs",
    template: "%s · Otaku Sync Docs",
  },
  description:
    "Setup guides, environment reference, architecture notes, and API documentation for the Otaku Sync monorepo.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        {children}
      </body>
    </html>
  );
}
