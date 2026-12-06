import type { Metadata } from "next";
import { jsonLdScript, landingJsonLd } from "@/lib/seo/site";
import HomeRoute from "./HomeRoute";

// Title, description, Open Graph and Twitter come from the root layout; this
// adds what is specific to `/`: its canonical URL and the Markdown copy.
export const metadata: Metadata = {
  alternates: {
    canonical: "/",
    types: { "text/markdown": [{ url: "/index.md", title: "JobWatch (Markdown)" }] },
  },
};

export default function Page() {
  return (
    <>
      {/* Structured data (schema.org): WebSite, Organization, SoftwareApplication. */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(landingJsonLd()) }}
      />
      <HomeRoute />
    </>
  );
}
