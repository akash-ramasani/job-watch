import type { Metadata } from "next";
import { Suspense } from "react";
import { PageFallback } from "@/components/auth/guards";
import LoginRoute from "./LoginRoute";
import { publicPageMetadata } from "@/lib/seo/site";

export const metadata: Metadata = publicPageMetadata({
  title: "Sign In",
  description:
    "Sign in to JobWatch to see new postings from the company job boards you track, your resume match scores, and the applications you have sent.",
  path: "/login",
});

export default function Page() {
  return (
    <Suspense fallback={<PageFallback />}>
      <LoginRoute />
    </Suspense>
  );
}
