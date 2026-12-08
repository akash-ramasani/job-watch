"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "./tokens";

// Two chips, after RunnSmart's TagInput chip: one short thing with an edge.

/** A chip that is on or off (a multi-select of short options). aria-pressed carries the state. */
export function ToggleChip({
  pressed,
  className,
  children,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & { pressed: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      {...props}
      className={cn(
        "inline-flex items-center rounded-[10px] border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:cursor-default",
        pressed
          ? "border-neutral-900/30 bg-neutral-900/[0.06] text-neutral-900"
          : "border-gray-200 text-gray-600 enabled:hover:bg-gray-900/[0.03] enabled:hover:text-gray-900",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** A chip with a remove button. Only the X removes it. */
export function RemovableChip({ children, onRemove, removeLabel, className }: { children: ReactNode; onRemove: () => void; removeLabel: string; className?: string }) {
  return (
    <span className={cn("inline-flex max-w-full items-center gap-2 rounded-[10px] border border-gray-200 bg-gray-50 py-1.5 pl-3 pr-2 text-sm text-gray-900", className)}>
      <span className="truncate">{children}</span>
      <button
        type="button"
        aria-label={removeLabel}
        title={removeLabel}
        onClick={onRemove}
        className="inline-flex size-4 shrink-0 items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-900/10 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-neutral-900"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}
