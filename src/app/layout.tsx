import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import { Analytics as VercelAnalytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { SITE_URL } from "@/lib/constants";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  INDEX_ROBOTS,
  OG_IMAGE,
  SITE_NAME,
  THEME_COLOR,
} from "@/lib/seo/site";
import { RESTORING_SCRIPT } from "@/contexts/signedInHint";
import Providers from "./providers";
import "../index.css";

// The one font: Inter, the closest free face to ramp.com's Lausanne, as a variable font (every weight in one file)
// served from this site. The files are in src/app/fonts, cut to Latin (about 70 KB each): no request to Google, at
// build time or in the browser. Exposed as --font-inter, which src/index.css makes Tailwind's --font-sans.
const inter = localFont({
  src: [
    { path: "./fonts/InterVariable.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/InterVariable-Italic.woff2", weight: "100 900", style: "italic" },
  ],
  display: "swap",
  variable: "--font-inter",
  fallback: ["ui-sans-serif", "system-ui", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
});

// The header's faces (components/header/SiteHeader.tsx), as on v0-optimus-delta.vercel.app: Instrument Sans for its
// words, JetBrains Mono for the small "TM". Both SIL Open Font License, Latin only, served from this site.
const instrumentSans = localFont({
  src: [{ path: "./fonts/InstrumentSans-Latin.woff2", weight: "400 700", style: "normal" }],
  display: "swap",
  variable: "--font-instrument",
  fallback: ["system-ui", "sans-serif"],
});
const jetbrainsMono = localFont({
  src: [{ path: "./fonts/JetBrainsMono-Latin.woff2", weight: "100 800", style: "normal" }],
  display: "swap",
  variable: "--font-jetbrains",
  fallback: ["monospace"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // Pages set a short title; "%s | JobWatch" is added here. `/` uses the default.
  title: { default: DEFAULT_TITLE, template: `%s | ${SITE_NAME}` },
  description: DEFAULT_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    "JobWatch",
    "job board tracker",
    "job alerts",
    "new job postings",
    "Greenhouse jobs",
    "Ashby jobs",
    "Lever jobs",
    "Workday jobs",
    "resume match score",
    "auto apply Chrome extension",
  ],
  authors: [{ name: "Akash Ramasani" }],
  creator: "Akash Ramasani",
  publisher: SITE_NAME,
  category: "technology",
  // The canonical URL is set by each public page (a canonical here would be
  // inherited by every route, signed-in ones included).
  robots: INDEX_ROBOTS,
  formatDetection: { telephone: false, email: false, address: false },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml", sizes: "any" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: [{ url: "/apple-touch-icon.png", type: "image/png", sizes: "180x180" }],
  },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "en_US",
    url: "/",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: [{ url: OG_IMAGE.url, alt: OG_IMAGE.alt }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: THEME_COLOR,
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${instrumentSans.variable} ${jetbrainsMono.variable} h-full bg-page`}>
      <body className="h-full">
        {/* Before #root is parsed: keeps the visitor page from flashing for a signed-in browser. */}
        <script dangerouslySetInnerHTML={{ __html: RESTORING_SCRIPT }} />
        {/* #root is styled in index.css (full height, above the page backdrop). */}
        <div id="root" className="h-full">
          <Providers>{children}</Providers>
        </div>
        <VercelAnalytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
