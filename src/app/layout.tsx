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

// The site's faces, as on v0-optimus-delta.vercel.app: Instrument Sans for all text, JetBrains Mono for labels, tags
// and the small "TM" (src/index.css makes them Tailwind's --font-sans and --font-mono). Both SIL Open Font License,
// Latin only, served from this site: no request to Google, at build time or in the browser.
// (Inter was the site's font until 2026-12-07. Its two files, 140 KB, were still preloaded on every page with
// nothing set in them; they were removed on 2026-12-09.)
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
    <html lang="en" className={`${instrumentSans.variable} ${jetbrainsMono.variable} h-full bg-page`}>
      <body className="h-full">
        {/* Before #root is parsed: keeps the visitor page from flashing for a signed-in browser. */}
        <script dangerouslySetInnerHTML={{ __html: RESTORING_SCRIPT }} />
        {/* What a signed-in browser sees until the app's own loading screen takes over: the bar and a page's shape,
            in the server's HTML, so the first paint is the dashboard's frame and not a blank page held back by the
            cover above for ~3 s (LCP). Hidden unless that cover is up (index.css, signedInHint.ts). */}
        <div id="jw-restoring-skeleton" aria-hidden className="fixed inset-0 z-[70] overflow-hidden bg-background">
          <div className="mx-auto flex h-20 max-w-[1400px] items-center justify-between px-6 lg:px-8">
            <span className="block h-7 w-32 animate-pulse rounded-sm bg-gray-900/[0.06]" />
            <span className="hidden items-center gap-12 md:flex">
              <span className="block h-4 w-20 rounded-sm bg-gray-900/[0.06]" /><span className="block h-4 w-12 rounded-sm bg-gray-900/[0.06]" /><span className="block h-4 w-28 rounded-sm bg-gray-900/[0.06]" />
            </span>
            <span className="flex items-center gap-4"><span className="block h-4 w-14 rounded-sm bg-gray-900/[0.06]" /><span className="block h-8 w-24 rounded-full bg-gray-900/[0.06]" /></span>
          </div>
          <div className="ramp-container">
            <div className="page-wrapper w-full">
              <div className="flex min-h-[96px] flex-col justify-center py-3">
                <span className="block h-10 w-56 animate-pulse rounded-sm bg-gray-900/[0.06] lg:h-12" />
                <span className="mt-3 block h-4 w-[28rem] max-w-full animate-pulse rounded-sm bg-gray-900/[0.06]" />
              </div>
              <div className="mt-6 h-[420px] animate-pulse border border-gray-900/10 bg-gray-900/[0.03]" />
            </div>
          </div>
        </div>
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
