import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/constants";
import { PRIVATE_ROUTES } from "@/lib/seo/site";

// AI crawlers, AI search indexers and the agents that fetch a page when a
// person asks an assistant about it. They are named so the permission is
// explicit; each gets the same rules as every other crawler.
const AI_AGENTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
  "Amazonbot",
  "meta-externalagent",
  "Bytespider",
  "DuckAssistBot",
  "MistralAI-User",
  "cohere-ai",
];

// The signed-in pages show nothing without an account, so crawlers skip them.
const disallow = [...PRIVATE_ROUTES];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow },
      { userAgent: AI_AGENTS, allow: "/", disallow },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
