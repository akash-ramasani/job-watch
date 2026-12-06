import type { Metadata } from "next";
import { Suspense } from "react";
import { PageFallback } from "@/components/auth/guards";
import HistoryRoute from "./HistoryRoute";
import { privatePageMetadata } from "@/lib/seo/site";

// Signed-in page: kept out of search results.
export const metadata: Metadata = privatePageMetadata("Sync History");

export default function Page() {
  return (
    <Suspense fallback={<PageFallback />}>
      <HistoryRoute />
    </Suspense>
  );
}
