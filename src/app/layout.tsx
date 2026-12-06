import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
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
  THEME_COLOR_DARK,
} from "@/lib/seo/site";
import { RESTORING_SCRIPT } from "@/contexts/signedInHint";
import "../layers.css"; // first: names the cascade layers
import "../index.css";
import Providers from "./providers";

// IBM Plex Sans for the interface, Plex Mono for code and ids. Exposed as CSS
// variables that the JobWatch theme (src/themes/jobwatch) names as its font
// families. Plex has true tabular figures, which keeps counts, scores and
// times steady as they update.
const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-plex-sans",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-plex-mono",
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
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLOR },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLOR_DARK },
  ],
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable} h-full`} suppressHydrationWarning>
      <body className="h-full">
        {/* Before #root is parsed: keeps the visitor page from flashing for a signed-in browser. */}
        <script dangerouslySetInnerHTML={{ __html: RESTORING_SCRIPT }} />
        <div id="root" className="h-full">
          <Providers>{children}</Providers>
        </div>
        <VercelAnalytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
