"use client";

import dynamic from "next/dynamic";
import { useAuth } from "@/contexts/AuthContext";
import { AuthLoading, PageFallback } from "@/components/auth/guards";

// Reads window.location while rendering, so it loads in the browser only.
const ExtensionAuth = dynamic(() => import("@/views/ExtensionAuth"), { ssr: false, loading: () => <PageFallback /> });

/** Reachable signed in or signed out: the Chrome extension opens it to get a session. */
export default function ExtensionAuthRoute() {
  const { loading } = useAuth();
  if (loading) return <AuthLoading />;
  return <ExtensionAuth />;
}
