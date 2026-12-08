"use client";

import { useEffect, type ReactNode } from "react";
import { signOut } from "firebase/auth";
import { auth } from "../../firebase";
import { loadFirestore } from "../../lib/lazyFirestore";
import type { AuthUser, FirestoreDate, UserMeta } from "../../types";

function toDate(value: FirestoreDate): Date {
  return typeof value === "object" && "toDate" in value ? value.toDate() : new Date(value);
}

function GateScreen({ tone, icon, title, children }: { tone: string; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="flex h-screen items-center justify-center bg-white px-4">
      <div className="text-center max-w-sm">
        <div className={`mx-auto mb-6 h-16 w-16 rounded-2xl ${tone} flex items-center justify-center`}>{icon}</div>
        <h2 className="text-xl font-bold text-gray-900">{title}</h2>
        <p className="mt-2 text-sm text-gray-500">{children}</p>
        <button onClick={() => signOut(auth)} className="mt-6 btn-secondary text-sm">Sign Out</button>
      </div>
    </div>
  );
}

/** Marks an expired account deactivated. Fire-and-forget, like the screen it sits behind. */
function DeactivateExpired({ uid }: { uid: string }) {
  useEffect(() => {
    // (The app shell is on every page, so Firestore comes through lib/lazyFirestore, not an import at the top.)
    loadFirestore()
      .then(({ db, doc, updateDoc }) => updateDoc(doc(db, "users", uid), { accountStatus: "deactivated", aiAccess: false }))
      .catch(() => {});
  }, [uid]);
  return null;
}

/**
 * Account status gate for signed-in, non-admin users: returns the screen to
 * show instead of the page (trial/access expired, pending, deactivated), or
 * null when the account may use the app.
 */
export function accountGate(user: AuthUser, userMeta: UserMeta): ReactNode {
  const status = userMeta.accountStatus;

  // Auto-deactivate expired accounts (Trial or Paid)
  if (userMeta.trialEndsAt && (status === "trial" || status === "active" || status === "pending")) {
    const trialEnd = toDate(userMeta.trialEndsAt);

    if (new Date() > trialEnd) {
      const isTrial = userMeta.accountType === "trial";
      return (
        <>
          <DeactivateExpired uid={user.uid} />
          <GateScreen
            tone="bg-red-50"
            title={isTrial ? "Trial Expired" : "Access Expired"}
            icon={
              <svg className="h-8 w-8 text-red-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            }
          >
            {isTrial
              ? "Your free trial has ended. Please contact us to continue using JobWatch."
              : "Your access period has ended. Please contact us to renew your account."}
          </GateScreen>
        </>
      );
    }
  }

  if (status === "pending") {
    return (
      <GateScreen
        tone="bg-amber-50"
        title="Account Pending Activation"
        icon={
          <svg className="h-8 w-8 text-amber-700" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
        }
      >
        Your account is being reviewed. You&apos;ll get access as soon as it&apos;s activated.
      </GateScreen>
    );
  }

  if (status === "deactivated") {
    return (
      <GateScreen
        tone="bg-gray-100"
        title="Account Deactivated"
        icon={
          <svg className="h-8 w-8 text-gray-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
          </svg>
        }
      >
        Your account has been deactivated. Please contact us if you believe this is a mistake.
      </GateScreen>
    );
  }

  return null;
}
