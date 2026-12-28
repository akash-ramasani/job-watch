import type { NextConfig } from "next";

// The Vercel project and the local .env files were written for Vite, so their
// variables are named VITE_*. Next.js only inlines NEXT_PUBLIC_* into browser
// code, so each one is mapped here: either name works, and VITE_* wins when
// both are set. Code reads them as process.env.NEXT_PUBLIC_<NAME>.
const PUBLIC_ENV = [
  "FIREBASE_API_KEY",
  "FIREBASE_AUTH_DOMAIN",
  "FIREBASE_PROJECT_ID",
  "FIREBASE_STORAGE_BUCKET",
  "FIREBASE_MESSAGING_SENDER_ID",
  "FIREBASE_APP_ID",
  "FIREBASE_MEASUREMENT_ID",
  "FIREBASE_VAPID_KEY",
  "RECAPTCHA_SITE_KEY",
  "REGISTER_SESSION_URL",
  "SENTRY_DSN",
  "POSTHOG_KEY",
  "POSTHOG_HOST",
  "LOGO_DEV_KEY",
] as const;

const env: Record<string, string> = {};
for (const name of PUBLIC_ENV) {
  env[`NEXT_PUBLIC_${name}`] = process.env[`VITE_${name}`] ?? process.env[`NEXT_PUBLIC_${name}`] ?? "";
}

// Sent with every response. No Content-Security-Policy on purpose: Firebase,
// reCAPTCHA, PostHog, Sentry, logo.dev and the map tiles all load from other
// origins and a policy would have to list each one.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
];

// Signed-in pages: kept out of search results (matches PRIVATE_ROUTES in
// src/lib/seo/site.ts and the Disallow lines in src/app/robots.ts).
const PRIVATE_ROUTES = ["jobs", "profile", "settings", "applications", "feeds", "users", "history", "extension-auth"];
const NOINDEX_HEADER = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];

// Plain-text files written for AI crawlers (public/llms.txt, llms-full.txt, index.md).
const LLM_FILE_CACHE = { key: "Cache-Control", value: "public, max-age=3600, must-revalidate" };

// The AWS build (NEXT_PUBLIC_BACKEND=aws): every "firebase/*" import is answered by src/aws/*, which gives the
// same functions on the JobWatch API and Amazon Cognito. No page imports change, and the Firebase SDK is not in
// the bundle. Without the variable the site is built on Firebase, as before.
const ON_AWS = process.env.NEXT_PUBLIC_BACKEND === "aws";
const AWS_ALIAS = Object.fromEntries(
  ["app", "app-check", "auth", "firestore", "functions", "storage", "messaging", "analytics"].map((part) => [`firebase/${part}`, `./src/aws/${part}.ts`]),
);

const nextConfig: NextConfig = {
  env,
  ...(ON_AWS ? { turbopack: { resolveAlias: AWS_ALIAS } } : {}),
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      ...PRIVATE_ROUTES.map((route) => ({ source: `/${route}/:path*`, headers: NOINDEX_HEADER })),
      ...["/llms.txt", "/llms-full.txt"].map((source) => ({
        source,
        headers: [{ key: "Content-Type", value: "text/plain; charset=utf-8" }, LLM_FILE_CACHE],
      })),
      {
        source: "/index.md",
        headers: [{ key: "Content-Type", value: "text/markdown; charset=utf-8" }, LLM_FILE_CACHE],
      },
    ];
  },
};

export default nextConfig;
