"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import ToastManager from "./ToastManager";
import { generateToastId, defaultToastDuration, type ToastItem, type ToastType } from "./toastUtils";

export interface ToastContextValue {
  showToast: (message: string, type?: ToastType, duration?: number) => void;
}

const ToastCtx = createContext<ToastContextValue>({ showToast: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback((message: string, type: ToastType = "success", duration: number = defaultToastDuration) => {
    const id = generateToastId();
    const toast: ToastItem = { id, message, type };

    setToasts((prev) => [...prev, toast]);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, duration);
  }, []);

  return (
    <ToastCtx.Provider value={{ showToast }}>
      {children}
      <ToastManager toasts={toasts} />
    </ToastCtx.Provider>
  );
}

export const useToast = (): ToastContextValue => useContext(ToastCtx);