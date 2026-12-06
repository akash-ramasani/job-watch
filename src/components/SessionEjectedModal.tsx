"use client";

import { useEffect, useState } from "react";
import { Globe, Monitor, Smartphone } from "lucide-react";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Button } from "@astryxdesign/core/Button";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { SessionDeviceInfo } from "../types";

interface SessionEjectedModalProps {
  open: boolean;
  /** The new session's device fingerprint, when known. */
  deviceInfo?: SessionDeviceInfo | null;
  onSignInAgain?: () => void;
}

const noop = () => {};

/**
 * Shown AFTER Firebase signOut() has already been called, when another login
 * took over the session. Informational: the user is already signed out.
 *
 *   - Cannot be dismissed (purpose="required": no Escape, no backdrop click)
 *   - Redirects to sign-in after a 10s countdown
 *   - Shows the new session's device fingerprint (browser, device, IP)
 */
export default function SessionEjectedModal({ open, deviceInfo, onSignInAgain }: SessionEjectedModalProps) {
  const [countdown, setCountdown] = useState(10);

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

  const hasDevice = !!(deviceInfo && (deviceInfo.browser || deviceInfo.deviceType || deviceInfo.ip));

  return (
    <Dialog isOpen={open} onOpenChange={noop} purpose="required" width={440}>
      <Layout
        header={<DialogHeader title="You've been signed out" subtitle="A new login was detected on another device." />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <Text>
                For security, only one active session is allowed at a time. You have been signed out of this device.
              </Text>

              {hasDevice && deviceInfo && (
                <List header={<Text type="label">New session</Text>} density="compact" edge="flush" hasDividers>
                  {deviceInfo.browser && (
                    <ListItem
                      startContent={<Monitor size={16} aria-hidden />}
                      label="Browser"
                      endContent={<Text color="secondary">{deviceInfo.browser}</Text>}
                    />
                  )}
                  {deviceInfo.deviceType && (
                    <ListItem
                      startContent={<Smartphone size={16} aria-hidden />}
                      label="Device"
                      endContent={<Text color="secondary">{deviceInfo.deviceType}</Text>}
                    />
                  )}
                  {deviceInfo.ip && (
                    <ListItem
                      startContent={<Globe size={16} aria-hidden />}
                      label="IP address"
                      endContent={
                        <Text color="secondary" hasTabularNumbers>
                          {deviceInfo.ip}
                        </Text>
                      }
                    />
                  )}
                </List>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <VStack gap={2}>
              <Button id="session-ejected-sign-in" variant="primary" label="Sign in again" onClick={onSignInAgain} width="100%" />
              <Text type="supporting" justify="center" display="block" hasTabularNumbers>
                Redirecting to sign-in in {countdown}s
              </Text>
            </VStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
