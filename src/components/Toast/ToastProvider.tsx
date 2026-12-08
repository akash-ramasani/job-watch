"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { generateToastId, defaultToastDuration, type ToastItem, type ToastType } from "./toastUtils";

// The toasts themselves (and Framer Motion, which animates them) are downloaded when the first one is shown: this
// provider wraps every page, and most visits never show one.
const ToastManager = dynamic(() => import("./ToastManager"), { ssr: false });

export interface ToastContextValue {
  showToast: (message: string, type?: ToastType, duration?: number) => void;
}

const ToastCtx = createContext<ToastContextValue>({ showToast: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // True from the first toast on: the manager stays mounted after that, so a toast can animate out.
  const [used, setUsed] = useState(false);

  const showToast = useCallback((message: string, type: ToastType = "success", duration: number = defaultToastDuration) => {
    const id = generateToastId();
    const toast: ToastItem = { id, message, type };

    setUsed(true);
    setToasts((prev) => [...prev, toast]);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, duration);
  }, []);

  return (
    <ToastCtx.Provider value={{ showToast }}>
      {children}
      {used && <ToastManager toasts={toasts} />}
    </ToastCtx.Provider>
  );
}

export const useToast = (): ToastContextValue => useContext(ToastCtx);
