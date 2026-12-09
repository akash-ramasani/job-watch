import type { Metadata } from "next";
import { Suspense } from "react";
import { PageFallback } from "@/components/auth/guards";
import SignupRoute from "./SignupRoute";
import { publicPageMetadata } from "@/lib/seo/site";

export const metadata: Metadata = publicPageMetadata({
  title: "Create Your Free Account",
  description:
    "Create a free JobWatch account to track company job boards on Greenhouse, Ashby, Lever and Workday, get alerts for new postings, and apply sooner.",
  path: "/signup",
});

export default function Page() {
  return (
    <Suspense fallback={<PageFallback />}>
      <SignupRoute />
    </Suspense>
  );
}
