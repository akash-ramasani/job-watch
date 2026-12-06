import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/seo/site";

// Public pages that should be in search results. /forgot-password is public
// but noindex, and the signed-in pages are not listed.
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: absoluteUrl("/"), changeFrequency: "weekly", priority: 1 },
    { url: absoluteUrl("/signup"), changeFrequency: "monthly", priority: 0.6 },
    { url: absoluteUrl("/login"), changeFrequency: "monthly", priority: 0.4 },
  ];
}
