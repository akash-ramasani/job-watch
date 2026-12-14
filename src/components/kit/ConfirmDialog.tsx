"use client";

import type { ReactNode } from "react";
import { ActionButton } from "./ActionButton";
import { Modal } from "./Modal";

// "Remove this?" before something the person wrote is taken away: the one dialog (./Modal) with its two actions.
// Cancel comes first, so it is where the keyboard starts and Enter keeps the thing.
//
// Not listed in ./index.ts, as Modal is not: it brings Headless UI with it. Import it from this file.
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  busy = false,
  tone = "danger",
}: {
  open: boolean;
  title: ReactNode;
  /** What goes, and what stays. */
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** The confirmed action is running: both buttons wait, the confirm button shows a spinner. */
  busy?: boolean;
  /** "danger" for something that is lost (red), "primary" for anything else. */
  tone?: "danger" | "primary";
}) {
  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) onCancel(); }}
      title={title}
      size="sm"
      footer={
        <>
          <ActionButton variant="secondary" autoFocus onClick={onCancel} disabled={busy}>{cancelLabel}</ActionButton>
          <ActionButton variant={tone} onClick={onConfirm} loading={busy}>{confirmLabel}</ActionButton>
        </>
      }
    >
      {children && <div className="space-y-3 text-sm/6 text-gray-600">{children}</div>}
    </Modal>
  );
}
