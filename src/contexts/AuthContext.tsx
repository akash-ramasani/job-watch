"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onIdTokenChanged } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase";
import { ADMIN_UID } from "../lib/constants";
import { ensureUserAvatar } from "../utils/avatar";
import { identify as analyticsIdentify, reset as analyticsReset } from "../lib/analytics";
import { identifyUserForErrors, clearUserForErrors } from "../lib/errorTracking";
import { SIGNED_IN_HINT_KEY } from "./signedInHint";
import type { AuthUser, Preferences, UserMeta } from "../types";

export interface AuthContextValue {
  /** The signed-in Firebase user, or null (also null until `loading` is false). */
  user: AuthUser | null;
  /** True until Firebase has restored (or ruled out) a session. */
  loading: boolean;
  /** Live `users/{uid}` document; null when signed out, not loaded yet, or missing. */
  userMeta: UserMeta | null;
  /** Live `users/{uid}/settings/preferences`, with defaults filled in. */
  preferences: Preferences;
  /** The JobWatch Chrome extension's content script is present on this page. */
  extInstalled: boolean;
  isAdmin: boolean;
}

const DEFAULT_PREFERENCES: Preferences = { aiScoringEnabled: true };

function setSignedInHint(signedIn: boolean) {
  try {
    if (signedIn) localStorage.setItem(SIGNED_IN_HINT_KEY, "1");
    else localStorage.removeItem(SIGNED_IN_HINT_KEY);
  } catch {
    /* storage unavailable: the hint is optional */
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [userMeta, setUserMeta] = useState<UserMeta | null>(null);
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [extInstalled, setExtInstalled] = useState(false);

  // True once this tab has seen a signed-in user (guards JW_LOGOUT sync)
  const hadUserRef = useRef(false);

  // Detect extension — runs once on mount, retries briefly to handle timing
  useEffect(() => {
    const check = () => {
      if (window.__JW_EXTENSION_INSTALLED__) {
        setExtInstalled(true);
        return true;
      }
      return false;
    };
    if (!check()) {
      // Retry a few times in case the content script hasn't injected yet
      const t1 = setTimeout(check, 200);
      const t2 = setTimeout(check, 800);
      return () => { clearTimeout(t1); clearTimeout(t2); };
    }
  }, []);

  const syncToExtension = async (u: AuthUser | null) => {
    if (!window.__JW_EXTENSION_INSTALLED__) return;
    if (u) {
      hadUserRef.current = true;
      try {
        const result = await u.getIdTokenResult();
        const expiresIn = Math.max(300, Math.floor((new Date(result.expirationTime).getTime() - Date.now()) / 1000));
        window.postMessage({ type: "JW_AUTH", idToken: result.token, refreshToken: u.refreshToken, uid: u.uid, expiresIn }, "*");
      } catch (e) {
        console.warn("[JobWatch] Could not sync auth to extension:", (e as Error)?.message);
      }
    } else if (hadUserRef.current) {
      // Only clear extension auth on a real logout in THIS tab. Firebase fires
      // an initial null on every page load in a logged-out tab, and forwarding
      // that as JW_LOGOUT silently wipes the extension's auth mid auto-apply.
      hadUserRef.current = false;
      window.postMessage({ type: "JW_LOGOUT" }, "*");
    }
  };

  // Sync auth state to extension.
  // onIdTokenChanged fires on login, logout, AND every ~1h when Firebase
  // silently refreshes the token — so the extension always has a fresh token.
  useEffect(() => {
    const unsub = onIdTokenChanged(auth, async (u) => {
      setUser(u);
      setLoading(false);
      setSignedInHint(!!u);
      syncToExtension(u);
      // Identify the user to analytics + error tracking, or clear on logout.
      if (u?.uid) {
        analyticsIdentify(u.uid, { is_admin: u.uid === ADMIN_UID });
        identifyUserForErrors(u.uid, { is_admin: u.uid === ADMIN_UID });
      } else {
        analyticsReset();
        clearUserForErrors();
      }
    });
    return () => unsub();
  }, []);

  // If the extension injects AFTER Firebase restores the session (e.g., late
  // document_idle injection), re-sync the active user to it.
  useEffect(() => {
    if (extInstalled && !loading) {
      syncToExtension(user);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extInstalled]);

  useEffect(() => {
    if (!user) {
      // Signed out: drop the previous user's data along with the listeners.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUserMeta(null);
      setPreferences(DEFAULT_PREFERENCES);
      return;
    }
    const ref = doc(db, "users", user.uid);
    const prefRef = doc(db, "users", user.uid, "settings", "preferences");

    const unsubMeta = onSnapshot(ref, (snap) => {
      const data = snap.exists() ? (snap.data() as UserMeta) : null;
      setUserMeta(data);
      // Backfill avatar for legacy users that signed up before avatars existed.
      if (data && !data.avatarUrl) {
        ensureUserAvatar(user.uid).catch(() => {});
      }
    });
    const unsubPrefs = onSnapshot(prefRef, (snap) => {
      // Keep the default when the doc exists but was only ever written with
      // other fields (e.g. jobTypes): a missing aiScoringEnabled means on.
      if (snap.exists()) setPreferences({ aiScoringEnabled: true, ...snap.data() });
    });

    return () => {
      unsubMeta();
      unsubPrefs();
    };
  }, [user]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, userMeta, preferences, extInstalled, isAdmin: user?.uid === ADMIN_UID }),
    [user, loading, userMeta, preferences, extInstalled],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
