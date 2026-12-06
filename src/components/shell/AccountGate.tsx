"use client";

import { useEffect, type ReactNode } from "react";
import { signOut } from "firebase/auth";
import { doc, updateDoc } from "firebase/firestore";
import { Ban, Clock, Hourglass } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { VStack } from "@astryxdesign/core/VStack";
import { auth, db } from "../../firebase";
import type { AuthUser, FirestoreDate, UserMeta } from "../../types";

function toDate(value: FirestoreDate): Date {
  return typeof value === "object" && "toDate" in value ? value.toDate() : new Date(value);
}

function GateScreen({ icon, title, children }: { icon: ReactNode; title: string; children: string }) {
  return (
    <VStack minHeight="60dvh" hAlign="center" vAlign="center" paddingBlock={10}>
      <EmptyState
        headingLevel={1}
        icon={icon}
        title={title}
        description={children}
        actions={<Button label="Sign out" onClick={() => signOut(auth)} />}
      />
    </VStack>
  );
}

/** Marks an expired account deactivated. Fire-and-forget, like the screen it sits behind. */
function DeactivateExpired({ uid }: { uid: string }) {
  useEffect(() => {
    updateDoc(doc(db, "users", uid), { accountStatus: "deactivated", aiAccess: false }).catch(() => {});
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
            title={isTrial ? "Trial expired" : "Access expired"}
            icon={<Clock size={32} aria-hidden />}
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
        title="Account pending activation"
        icon={<Hourglass size={32} aria-hidden />}
      >
        {"Your account is being reviewed. You'll get access as soon as it's activated."}
      </GateScreen>
    );
  }

  if (status === "deactivated") {
    return (
      <GateScreen
        title="Account deactivated"
        icon={<Ban size={32} aria-hidden />}
      >
        Your account has been deactivated. Please contact us if you believe this is a mistake.
      </GateScreen>
    );
  }

  return null;
}
