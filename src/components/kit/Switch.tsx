"use client";

import { cn } from "./tokens";

// An on/off switch: a <button role="switch">, so Space and Enter flip it and a
// screen reader says "on" or "off". 44x24 like RunnSmart's. Give it a `label`
// (read by screen readers) when there is no visible text naming it.
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  className,
  title,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
  title?: string;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        // v0-optimus-delta.vercel.app's Monthly / Annual toggle: a 56 x 28 pill at 10% ink, a 20px ink knob.
        "inline-flex h-7 w-14 shrink-0 cursor-pointer items-center rounded-full bg-gray-900/10 p-1 transition-colors hover:bg-gray-900/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none block size-5 rounded-full transition-transform duration-120 ease-out",
          checked ? "translate-x-7 bg-gray-900" : "translate-x-0 bg-gray-900/40",
        )}
      />
    </button>
  );
}
