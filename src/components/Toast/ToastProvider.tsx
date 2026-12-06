"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { ToastViewport, useToast as useAstryxToast } from "@astryxdesign/core/Toast";
import { defaultToastDuration, type ToastType } from "./toastUtils";

export interface ToastContextValue {
  showToast: (message: string, type?: ToastType, duration?: number) => void;
}

const ToastCtx = createContext<ToastContextValue>({ showToast: () => {} });

/**
 * Bridges the app's `showToast(message, type, duration)` to Astryx's toast
 * system. It must sit inside the ToastViewport: Astryx's useToast reads the
 * viewport from context.
 */
function ToastBridge({ children }: { children: ReactNode }) {
  const show = useAstryxToast();

  const showToast = useCallback(
    (message: string, type: ToastType = "success", duration: number = defaultToastDuration) => {
      show({
        body: message,
        // Astryx toasts come in two looks: neutral (info) and error.
        type: type === "error" ? "error" : "info",
        isAutoHide: true,
        autoHideDuration: duration,
        // The same message fired twice in a row shows once.
        uniqueID: `${type}:${message}`,
      });
    },
    [show],
  );

  const value = useMemo(() => ({ showToast }), [showToast]);
  return <ToastCtx.Provider value={value}>{children}</ToastCtx.Provider>;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <ToastViewport position="bottomEnd">
      <ToastBridge>{children}</ToastBridge>
    </ToastViewport>
  );
}

export const useToast = (): ToastContextValue => useContext(ToastCtx);
