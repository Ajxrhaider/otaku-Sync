// apps/web/src/app/layout.tsx
//
// Root layout for the whole web app. Loads the brand typefaces (Inter for
// body copy, Space Grotesk for headings — per the Otaku Sync design system),
// exports site-wide metadata, and wraps every route in the dark theme shell.
//
// Fonts are SELF-HOSTED via @fontsource-variable packages (npm) instead of
// next/font/google: no runtime dependency on fonts.googleapis.com, builds
// work offline / behind proxies, and there is no render-blocking font CSS
// fetch. (Google Fonts was previously a hard build failure in restricted
// networks — this removes that whole class of problem.)
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Inter — body text. Variable font (wght 100–900), latin subset, swapped in
// without layout shift (`display: swap` is next/font's default).
const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--font-inter",
  weight: "100 900",
});

// Space Grotesk — headings and UI accents (design-system display face).
const spaceGrotesk = localFont({
  src: "../../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2",
  variable: "--font-space-grotesk",
  weight: "300 700",
});

// Page metadata shown by search engines, browsers, and link previews.
export const metadata: Metadata = {
  title: {
    default: "Otaku Sync — Unify your anime & manga tracking",
    template: "%s · Otaku Sync",
  },
  description:
    "Synchronize anime watching and manga reading progress across ten tracking platforms — online and offline — from one dashboard.",
  applicationName: "Otaku Sync",
};

// Viewport-level settings: dark UI color scheme + theme color for mobile
// browser chrome.
export const viewport: Viewport = {
  themeColor: "#030712",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: next/font and Tailwind may adjust classes
    // during hydration; silences the harmless mismatch warnings.
    <html lang="en" suppressHydrationWarning>
      <body
        className={`min-h-full flex flex-col font-sans antialiased ${inter.variable} ${spaceGrotesk.variable}`}
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
