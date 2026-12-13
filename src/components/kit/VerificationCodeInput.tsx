"use client";

import { useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { cn } from "./tokens";

// A one-time code, after RunnSmart's VerificationCodeInput: one real input
// (so paste, autofill from SMS and the keyboard all just work) laid
// invisibly over a row of cells that only draw the digits. Cells are square,
// capped at 56px, and shrink to fit a narrow phone.
const CELL_MAX_PX = 56;
const CELL_GAP_PX = 8;

export function VerificationCodeInput({
  value,
  onChange,
  length = 6,
  className,
  disabled,
  autoFocus,
  id,
  name,
  "aria-label": ariaLabel,
  onFocus,
  onBlur,
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "inputMode" | "maxLength"> & {
  value: string;
  onChange: (value: string) => void;
  length?: number;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);
  const digits = useMemo(() => value.replace(/\D/g, "").slice(0, length), [length, value]);
  const update = (next: string) => onChange(next.replace(/\D/g, "").slice(0, length));

  return (
    <div
      className={cn("relative w-full", disabled && "opacity-60", className)}
      style={{ maxWidth: length * CELL_MAX_PX + (length - 1) * CELL_GAP_PX }}
      onClick={() => ref.current?.focus()}
    >
      <input
        ref={ref}
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        disabled={disabled}
        value={digits}
        onChange={(e) => update(e.target.value)}
        onPaste={(e) => { e.preventDefault(); update(e.clipboardData.getData("text")); }}
        onFocus={(e) => { setFocused(true); onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); onBlur?.(e); }}
        aria-label={ariaLabel ?? `${length} digit verification code`}
        maxLength={length}
        pattern={`[0-9]{${length}}`}
        className="absolute inset-0 z-10 size-full cursor-text opacity-0 disabled:cursor-not-allowed"
      />
      <div aria-hidden className="grid w-full gap-2" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
        {Array.from({ length }).map((_, i) => {
          const active = focused && i === Math.min(digits.length, length - 1);
          return (
            <div
              key={i}
              className={cn(
                "flex aspect-square min-h-11 items-center justify-center rounded-sm border bg-transparent font-mono text-lg font-semibold text-gray-900 shadow-sm transition-[border-color,box-shadow] duration-120 ease-out",
                active ? "border-neutral-900 ring-4 ring-neutral-900/10" : "border-gray-300",
              )}
            >
              {digits[i] ?? ""}
            </div>
          );
        })}
      </div>
    </div>
  );
}
