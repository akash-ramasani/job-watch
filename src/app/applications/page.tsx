import type { Metadata } from "next";
import { Suspense } from "react";
import { PageFallback } from "@/components/auth/guards";
import ApplicationsRoute from "./ApplicationsRoute";
import { privatePageMetadata } from "@/lib/seo/site";

// Signed-in page: kept out of search results.
export const metadata: Metadata = privatePageMetadata("Applications");

export default function Page() {
  return (
    <Suspense fallback={<PageFallback />}>
      <ApplicationsRoute />
    </Suspense>
  );
}
