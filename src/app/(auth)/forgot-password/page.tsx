import type { Metadata } from "next";
import { Suspense } from "react";
import { PageFallback } from "@/components/auth/guards";
import ForgotPasswordRoute from "./ForgotPasswordRoute";
import { publicPageMetadata } from "@/lib/seo/site";

export const metadata: Metadata = publicPageMetadata({
  title: "Reset Your Password",
  description:
    "Reset the password for your JobWatch account. Enter your email address and we will send you a link to choose a new one.",
  path: "/forgot-password",
  // Nothing here to find in search; links on the page may still be followed.
  robots: { index: false, follow: true },
});

export default function Page() {
  return (
    <Suspense fallback={<PageFallback />}>
      <ForgotPasswordRoute />
    </Suspense>
  );
}
