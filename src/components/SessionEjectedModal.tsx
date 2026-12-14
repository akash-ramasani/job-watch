"use client";

import { useEffect, useRef, useState } from "react";
import { Globe, Monitor, ShieldAlert, Smartphone } from "lucide-react";
import { ActionButton, Badge, cardDividerCls, cn, eyebrowCls } from "./kit";
// (Not part of "./kit": see the note at the top of its index.ts.)
import { Modal } from "./kit/Modal";
import type { SessionDeviceInfo } from "../types";

interface SessionEjectedModalProps {
  open: boolean;
  /** The new session's device fingerprint, when known. */
  deviceInfo?: SessionDeviceInfo | null;
  onSignInAgain?: () => void;
}

/**
 * Shown AFTER Firebase signOut() has already been called, when the account was signed in on another device. It only
 * informs: the person is already signed out here.
 *
 *   - It cannot be dismissed (no close button, Escape and a click outside do nothing): the only way on is its own
 *     "Sign in again" button, so nothing of the signed-out app can be used behind it.
 *   - It goes to the sign-in page by itself after 10 seconds.
 *   - It shows the new session's device fingerprint (browser, device, IP) when known.
 */
export default function SessionEjectedModal({ open, deviceInfo, onSignInAgain }: SessionEjectedModalProps) {
  const [countdown, setCountdown] = useState(10);
  // The keyboard starts on Sign in again: with no close button, the dialog would otherwise focus its own panel.
  const signInRef = useRef<HTMLButtonElement>(null);

  // Auto-redirect countdown
  useEffect(() => {
    if (!open) {
      // Reset the countdown when the modal is dismissed so it starts fresh
      // next time it opens. This is a deliberate sync with the `open` prop.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCountdown(10);
      return;
    }

    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          onSignInAgain?.();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [open, onSignInAgain]);

  const rows = deviceInfo
    ? [
        { key: "browser", icon: Monitor, label: "Browser", value: deviceInfo.browser },
        { key: "device", icon: Smartphone, label: "Device", value: deviceInfo.deviceType },
        { key: "ip", icon: Globe, label: "IP", value: deviceInfo.ip },
      ].filter((r) => r.value)
    : [];

  return (
    <Modal
      initialFocus={signInRef}
      open={open}
      onClose={() => {}}
      dismissible={false}
      size="sm"
      icon={<ShieldAlert />}
      title="You've been signed out"
      description="A new login was detected on another device. For security, only one active session is allowed at a time. You have been signed out of this device."
      footer={
        <>
          <p className="mr-auto text-xs/5 text-gray-500">
            Redirecting to sign-in in <span className="font-medium tabular-nums text-gray-900">{countdown}s</span>
          </p>
          <ActionButton id="session-ejected-sign-in" ref={signInRef} onClick={onSignInAgain}>
            Sign in again
          </ActionButton>
        </>
      }
    >
      <Badge tone="negative">Session terminated</Badge>

      {/* Device info: a group under a hairline, not a box of its own (nothing inside a card draws another card). */}
      {rows.length > 0 && (
        <div className={cn("mt-6 border-t pt-6", cardDividerCls)}>
          <p className={eyebrowCls}>New session fingerprint</p>
          <ul className="mt-3 space-y-2">
            {rows.map(({ key, icon: Icon, label, value }) => (
              <li key={key} className="flex items-center gap-2.5 text-sm/6 text-gray-700">
                <Icon className="size-4 shrink-0 text-gray-500" aria-hidden />
                <span>{label}: <span className="font-medium text-gray-900">{value}</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
