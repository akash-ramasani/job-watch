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
        // v0-optimus-delta.vercel.app's tag ("SOC 2"): square, a 10% hairline, JetBrains Mono; chosen: solid ink.
        "inline-flex items-center border px-4 py-2 font-mono text-sm transition-colors duration-120 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900 disabled:cursor-default",
        pressed
          ? "border-gray-900 bg-gray-900 text-page"
          : "border-gray-900/10 text-gray-900/70 enabled:hover:border-gray-900/30 enabled:hover:text-gray-900",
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
    <span className={cn("inline-flex max-w-full items-center gap-2 border border-gray-900/10 py-1.5 pl-3 pr-2 font-mono text-sm text-gray-900", className)}>
      <span className="truncate">{children}</span>
      <button
        type="button"
        aria-label={removeLabel}
        title={removeLabel}
        onClick={onRemove}
        data-icon-motion="close"
        className="inline-flex size-4 shrink-0 items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-900/10 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-neutral-900"
      >
        <X className="motion-icon size-3.5" aria-hidden />
      </button>
    </span>
  );
}
