"use client";

import { Redirect } from "@/components/auth/guards";

// Unknown paths go to `/`, like the old catch-all route.
export default function NotFound() {
  return <Redirect to="/" />;
}
