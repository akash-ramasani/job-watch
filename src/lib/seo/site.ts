import type { Metadata } from "next";
import { SITE_URL } from "@/lib/constants";

// One place for the words and facts that search engines and AI crawlers read:
// page titles, descriptions, the social image, the route lists for robots and
// the sitemap, and the structured data on the landing page. Every statement
// here must match what the landing page (src/views/LandingPage) shows.

export const SITE_NAME = "JobWatch";

/** Default <title> (the landing page). Child routes use `%s | JobWatch`. */
export const DEFAULT_TITLE = "JobWatch: Job Board Tracker, Resume Match & Auto-Apply";

export const DEFAULT_DESCRIPTION =
  "JobWatch watches Greenhouse, Ashby, Lever and Workday job boards for new postings, scores each one against your resume and helps you apply first from Chrome.";

/** Brand colours, from the site's theme (indigo-600 on white, see src/index.css). */
/** The browser bar follows the page background (the JobWatch theme's body color, light and dark). */
export const THEME_COLOR = "#eef1f5";
export const THEME_COLOR_DARK = "#151c26";
/** The installed app's splash and title bar: the theme's accent and page background. */
export const BRAND_COLOR = "#0f766e";
export const BACKGROUND_COLOR = "#eef1f5";

/** public/og-image.png; the size is the file's real size. */
export const OG_IMAGE = {
  url: "/og-image.png",
  width: 1200,
  height: 630,
  type: "image/png",
  alt: "JobWatch: new job postings from company job boards, scored against your resume",
};

/** Pages a visitor can open without an account. */
export const PUBLIC_ROUTES = ["/", "/login", "/signup", "/forgot-password"] as const;

/** Pages that only make sense after sign-in; kept out of search results. */
export const PRIVATE_ROUTES = [
  "/jobs",
  "/profile",
  "/applications",
  "/feeds",
  "/users",
  "/history",
  "/extension-auth",
] as const;

/** Absolute URL for a path on the site. */
export function absoluteUrl(path = "/"): string {
  return path === "/" ? SITE_URL : `${SITE_URL}${path}`;
}

const GOOGLE_BOT_PREVIEWS = {
  "max-snippet": -1,
  "max-image-preview": "large",
  "max-video-preview": -1,
} as const;

/** Robots directives for pages that should be in search results. */
export const INDEX_ROBOTS: NonNullable<Metadata["robots"]> = {
  index: true,
  follow: true,
  googleBot: { index: true, follow: true, ...GOOGLE_BOT_PREVIEWS },
};

/** Robots directives for signed-in pages. */
export const NOINDEX_ROBOTS: NonNullable<Metadata["robots"]> = {
  index: false,
  follow: false,
  googleBot: { index: false, follow: false },
};

interface PageMetaInput {
  /** Short page title; the root layout appends " | JobWatch". */
  title: string;
  description: string;
  path: string;
  /** Defaults to index + follow. */
  robots?: Metadata["robots"];
}

/**
 * Metadata for a public page: its own title, description and canonical URL.
 * Open Graph and Twitter are written out in full because Next.js replaces
 * (does not deep-merge) those objects when a page sets them.
 */
export function publicPageMetadata({ title, description, path, robots = INDEX_ROBOTS }: PageMetaInput): Metadata {
  const fullTitle = `${title} | ${SITE_NAME}`;
  return {
    title,
    description,
    alternates: { canonical: path },
    robots,
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      url: path,
      title: fullTitle,
      description,
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [{ url: OG_IMAGE.url, alt: OG_IMAGE.alt }],
    },
  };
}

/** Metadata for a signed-in page: a title for the browser tab, and noindex. */
export function privatePageMetadata(title: string): Metadata {
  return { title, robots: NOINDEX_ROBOTS };
}

/** The six features named on the landing page, in its order and wording. */
export const LANDING_FEATURES = [
  {
    title: "Feeds that sync every minute",
    description:
      "Connect Greenhouse, AshbyHQ, Lever, Workable, SmartRecruiters, BambooHR, Workday, Oracle Cloud and Eightfold.ai job boards once; JobWatch checks for new postings automatically every minute.",
  },
  {
    title: "Push notifications",
    description: "Desktop and mobile alerts when a company posts a new role.",
  },
  {
    title: "Smart filters",
    description: "Filter by company, role title, location and state.",
  },
  {
    title: "Sync history",
    description: "See when each sync ran, how many jobs were found, and whether anything failed.",
  },
  {
    title: "Secure by design",
    description: "Built on Firebase with per-user data isolation.",
  },
  {
    title: "Works on your phone",
    description: "Responsive design for phone, tablet and desktop.",
  },
] as const;

/** The figures in the landing page's stats row (shown there from this list). */
export const LANDING_STATS = [
  { value: "28K+", label: "Job postings monitored" },
  { value: "4,700+", label: "Companies tracked" },
  { value: "28", label: "Job board platforms" },
  { value: "~3 min", label: "Median time to spot a new posting" },
] as const;

/**
 * Structured data for the landing page (schema.org JSON-LD): the site, the
 * organisation behind it, and the product. No ratings or reviews: the site has
 * no verified ones to cite.
 */
export function landingJsonLd() {
  const orgId = `${SITE_URL}/#organization`;
  const siteId = `${SITE_URL}/#website`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": siteId,
        url: SITE_URL,
        name: SITE_NAME,
        description: DEFAULT_DESCRIPTION,
        inLanguage: "en-US",
        publisher: { "@id": orgId },
      },
      {
        "@type": "Organization",
        "@id": orgId,
        name: SITE_NAME,
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/icon-512.png`,
          width: 512,
          height: 512,
        },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: SITE_NAME,
        url: SITE_URL,
        description: DEFAULT_DESCRIPTION,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web, Chrome",
        image: absoluteUrl(OG_IMAGE.url),
        featureList: LANDING_FEATURES.map((f) => `${f.title}: ${f.description}`),
        // The landing page's pricing section lists a Free plan at $0. The paid
        // plans there are marked "Coming Soon", so they are not offered here.
        offers: {
          "@type": "Offer",
          name: "Free",
          price: "0",
          priceCurrency: "USD",
          url: absoluteUrl("/signup"),
        },
        publisher: { "@id": orgId },
        isPartOf: { "@id": siteId },
      },
    ],
  };
}

/** Serialise JSON-LD for a <script> tag; `<` is escaped so it cannot close the tag. */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
