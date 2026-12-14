"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "./tokens";

// One choice out of a few, shown side by side (the Jobs page's time window, the sign-in form's Email / Phone): a faint
// pill holding the options, the chosen one in the page colour. It is a radio group to assistive technology: Tab
// reaches the chosen option, the arrow keys move the choice, Home and End go to the ends. Too wide for the screen,
// it scrolls sideways. The chosen option changes in 120ms, ease-out.

export type SegmentedOption<T extends string> = { value: T; label: ReactNode };

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
  size = "md",
  fullWidth = false,
  scrollable = true,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedOption<T>[];
  /** The group's name for screen readers ("Posted within"). */
  label: string;
  size?: "sm" | "md";
  /** Options share the full width (a form's two ways to sign in). */
  fullWidth?: boolean;
  /** Scrolls sideways when too wide (default). Off where an option carries a tag that pokes out above it. */
  scrollable?: boolean;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = Math.max(0, options.findIndex((o) => o.value === value));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const next =
      e.key === "ArrowRight" || e.key === "ArrowDown" ? (at + 1) % options.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (at - 1 + options.length) % options.length
          : e.key === "Home" ? 0
            : e.key === "End" ? options.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "max-w-full gap-0.5 rounded-full bg-gray-900/[0.05] p-1",
        scrollable && "no-scrollbar overflow-x-auto",
        fullWidth ? "flex w-full" : "inline-flex",
        className,
      )}
    >
      {options.map((o, i) => {
        const on = i === at;
        return (
          <button
            key={o.value}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full font-medium outline-none transition-[color,background-color,box-shadow] duration-120 ease-out focus-visible:ring-2 focus-visible:ring-gray-900/40",
              size === "sm" ? "h-7 px-3 text-xs" : "h-8 px-4 text-sm",
              fullWidth && "flex-1",
              on ? "bg-page text-gray-900 shadow-xs" : "text-gray-500 hover:text-gray-900",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
