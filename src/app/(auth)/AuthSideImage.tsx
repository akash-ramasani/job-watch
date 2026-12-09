"use client";

import { usePathname } from "next/navigation";

// The picture beside the sign-in forms, served from this site (public/auth). Sign up has its own.
export default function AuthSideImage() {
  const signup = usePathname()?.startsWith("/signup");
  return (
    <div className="relative hidden w-0 flex-1 lg:block">
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed local picture, sized by its box */}
      <img
        key={signup ? "signup" : "workspace"}
        className="absolute inset-0 size-full object-cover"
        src={signup ? "/auth/signup.webp" : "/auth/workspace.webp"}
        alt=""
        fetchPriority="high"
        decoding="async"
      />
      <div className="absolute inset-y-0 left-0 w-32 bg-gradient-to-r from-page to-transparent" />
    </div>
  );
}
