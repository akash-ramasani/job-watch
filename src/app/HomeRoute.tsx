"use client";

import dynamic from "next/dynamic";
import { useAuth } from "@/contexts/AuthContext";
import { AuthLoading, useSignedInHint } from "@/components/auth/guards";
import { HomeSkeleton } from "@/components/skeletons/PageSkeletons";
import LandingPage from "@/views/LandingPage";

// The dashboard loads only for signed-in users, so visitors (and crawlers)
// of the landing page don't download it.
const Home = dynamic(() => import("@/views/Home"), { loading: () => <HomeSkeleton /> });

/**
 * `/`: the landing page for visitors, the dashboard for signed-in users.
 *
 * The landing page is the default, so it is in the server-rendered HTML and is
 * never hidden behind the auth check. A browser that was signed in last time
 * (localStorage hint, read after hydration) shows the loading screen instead
 * while Firebase restores the session; until hydration the inline script in
 * the root layout keeps the landing page from flashing.
 */
export default function HomeRoute() {
  const { user, loading, userMeta } = useAuth();
  const wasSignedIn = useSignedInHint();

  if (user) return <Home user={user} userMeta={userMeta} />;
  if (loading && wasSignedIn) return <AuthLoading />;
  return <LandingPage />;
}
