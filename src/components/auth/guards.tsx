"use client";
import { GenericPageSkeleton, SignedInSkeleton } from "../skeletons/PageSkeletons";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "../../contexts/AuthContext";
import { liftRestoringCover, SIGNED_IN_HINT_KEY } from "../../contexts/signedInHint";
import type { AuthUser, Preferences, UserMeta } from "../../types";

// The signed-in person's lists, opened on every signed-in page so the page that shows them has them at once
// (lib/liveStore). Loaded on its own: it brings the database library, which visitor pages must not load.
const KeepWarm = dynamic(() => import("./KeepWarm"), { ssr: false });

/** What a signed-in route gets: the same values the old `<Route>` elements passed as props. */
export interface SignedInAuth {
  user: AuthUser;
  userMeta: UserMeta | null;
  preferences: Preferences;
  isAdmin: boolean;
  extInstalled: boolean;
}

/** While a returning account is restored: the signed-in layout's skeleton, the dashboard's on `/`. */
export function AuthLoading() {
  const home = usePathname() === "/";
  return <div role="status" aria-label="Loading JobWatch"><SignedInSkeleton home={home} /></div>;
}

/** Fallback shown while a lazily-loaded route chunk is fetched. */
export function PageFallback() {
  return <GenericPageSkeleton />;
}

const noopSubscribe = () => () => {};
const readSignedInHint = () => {
  try {
    return localStorage.getItem(SIGNED_IN_HINT_KEY) === "1";
  } catch {
    return false;
  }
};

/**
 * True when this browser was signed in last time (localStorage hint). Always
 * false on the server and while hydrating, so the server HTML is matched; the
 * real value arrives in the render right after.
 *
 * Also lifts the cover that the inline script in src/app/layout.tsx puts over
 * the server-rendered visitor page for such a browser, once this component
 * shows the loading screen instead of that page.
 */
export function useSignedInHint(): boolean {
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const wasSignedIn = useSyncExternalStore(noopSubscribe, readSignedInHint, () => false);
  useEffect(() => {
    if (hydrated) liftRestoringCover();
  }, [hydrated]);
  return wasSignedIn;
}

/** Client-side redirect that replaces the history entry (the old `<Navigate to replace />`). */
export function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(to);
  }, [router, to]);
  return null;
}

type SignedInChildren = ReactNode | ((auth: SignedInAuth) => ReactNode);

function renderSignedIn(children: SignedInChildren, auth: SignedInAuth) {
  return typeof children === "function" ? children(auth) : children;
}

/** Signed-in users only; signed-out visitors go to `/`. */
export function RequireAuth({ children }: { children: SignedInChildren }) {
  const { user, loading, userMeta, preferences, isAdmin, extInstalled } = useAuth();
  if (loading) return <AuthLoading />;
  if (!user) return <Redirect to="/" />;
  return <><KeepWarm uid={user.uid} />{renderSignedIn(children, { user, userMeta, preferences, isAdmin, extInstalled })}</>;
}

/** The admin account only; everyone else (signed in or not) goes to `/`. */
export function RequireAdmin({ children }: { children: SignedInChildren }) {
  const { user, loading, userMeta, preferences, isAdmin, extInstalled } = useAuth();
  if (loading) return <AuthLoading />;
  if (!user || !isAdmin) return <Redirect to="/" />;
  return <><KeepWarm uid={user.uid} />{renderSignedIn(children, { user, userMeta, preferences, isAdmin, extInstalled })}</>;
}

/**
 * Signed-out pages (login, signup, forgot password); signed-in users go to `/`.
 * The page renders while the session is still being restored, so its HTML is
 * in the server response. A browser that was signed in last time gets the
 * loading screen instead, so the form does not flash before the redirect.
 */
export function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const wasSignedIn = useSignedInHint();
  if (user) return <Redirect to="/" />;
  if (loading && wasSignedIn) return <AuthLoading />;
  return <>{children}</>;
}
