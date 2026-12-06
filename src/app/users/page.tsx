import type { Metadata } from "next";
import { Suspense } from "react";
import { PageFallback } from "@/components/auth/guards";
import UsersRoute from "./UsersRoute";
import { privatePageMetadata } from "@/lib/seo/site";

// Signed-in page: kept out of search results.
export const metadata: Metadata = privatePageMetadata("Users");

export default function Page() {
  return (
    <Suspense fallback={<PageFallback />}>
      <UsersRoute />
    </Suspense>
  );
}
