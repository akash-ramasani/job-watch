"use client";
import { Skeleton } from "../kit/Skeleton";
import { GenericPageSkeleton } from "../skeletons/PageSkeletons";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../contexts/AuthContext";
import { liftRestoringCover, SIGNED_IN_HINT_KEY } from "../../contexts/signedInHint";
import type { AuthUser, Preferences, UserMeta } from "../../types";

/** What a signed-in route gets: the same values the old `<Route>` elements passed as props. */
export interface SignedInAuth {
  user: AuthUser;
  userMeta: UserMeta | null;
  preferences: Preferences;
  isAdmin: boolean;
  extInstalled: boolean;
}

/** Full-screen placeholder while Firebase restores the session. */
/** While a returning account is restored: the signed-in layout's skeleton (no splash: pages have skeletons). */
export function AuthLoading() {
  return (
    <div className="min-h-screen bg-background" role="status" aria-label="Loading JobWatch">
      <div className="mx-auto flex h-20 max-w-[1400px] items-center justify-between px-6 lg:px-8">
        <Skeleton className="h-7 w-32" />
        <div className="hidden items-center gap-12 md:flex">{[20, 12, 28].map((w, i) => <Skeleton key={i} className="h-4" style={{ width: `${w * 4}px` }} />)}</div>
        <div className="flex items-center gap-4"><Skeleton className="h-4 w-14" /><Skeleton className="h-8 w-24 rounded-full" /></div>
      </div>
      <div className="ramp-container"><GenericPageSkeleton /></div>
    </div>
  );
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
  return <>{renderSignedIn(children, { user, userMeta, preferences, isAdmin, extInstalled })}</>;
}

/** The admin account only; everyone else (signed in or not) goes to `/`. */
export function RequireAdmin({ children }: { children: SignedInChildren }) {
  const { user, loading, userMeta, preferences, isAdmin, extInstalled } = useAuth();
  if (loading) return <AuthLoading />;
  if (!user || !isAdmin) return <Redirect to="/" />;
  return <>{renderSignedIn(children, { user, userMeta, preferences, isAdmin, extInstalled })}</>;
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
