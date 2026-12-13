"use client";

import type { ReactNode } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { ActionButton } from "./ActionButton";
import { cardFooterCls, cn } from "./tokens";

// "Remove this?" before something the person wrote is taken away. The same panel as the account's delete dialog
// (Security/DeleteAccountCard): the page colour, a hairline ring, the actions on the tinted strip. Cancel comes first,
// so it is where the keyboard starts and Enter keeps the thing.
//
// Not listed in ./index.ts, as Dropdown is not: it brings Headless UI with it. Import it from this file.
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: ReactNode;
  /** What goes, and what stays. */
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={open} onClose={onCancel} className="relative z-50">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm transition-opacity data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in"
      />
      <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
        <div className="flex min-h-full items-end justify-center p-4 sm:items-center sm:p-0">
          <DialogPanel
            transition
            className="relative w-full transform overflow-hidden rounded-2xl bg-page text-left shadow-2xl ring-1 ring-gray-900/10 transition-all data-closed:translate-y-4 data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in sm:my-8 sm:max-w-md data-closed:sm:translate-y-0 data-closed:sm:scale-95"
          >
            <div className="space-y-3 px-6 py-6 sm:px-8">
              <DialogTitle as="h2" className="text-lg/7 font-medium text-gray-900">{title}</DialogTitle>
              {children && <div className="space-y-3 text-sm/6 text-gray-600">{children}</div>}
            </div>
            <div className={cn("flex items-center justify-end gap-3 px-6 py-4 sm:px-8", cardFooterCls)}>
              <ActionButton variant="secondary" autoFocus onClick={onCancel}>{cancelLabel}</ActionButton>
              <ActionButton variant="danger" onClick={onConfirm}>{confirmLabel}</ActionButton>
            </div>
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}
