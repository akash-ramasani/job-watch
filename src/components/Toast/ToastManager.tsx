"use client";

import { AnimatePresence } from "framer-motion";
import Toast from "./Toast";

import type { ToastItem } from "./toastUtils";

export default function ToastManager({ toasts }: { toasts: ToastItem[] }) {
  return (
    <div className="fixed bottom-6 right-6 z-50 space-y-3">
      <AnimatePresence>
        {toasts.map((toast) => (
          <Toast
            key={toast.id}
            message={toast.message}
            type={toast.type}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}