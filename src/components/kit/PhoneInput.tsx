"use client";

import type { ChangeEvent } from "react";
import { cn } from "./tokens";

// A US phone number: the +1 prefix sits inside the same input box as the
// number, divided by a hairline. Shows (XXX) XXX-XXXX, reports E.164.

/** Formats as (XXX) XXX-XXXX. */
export function formatUSPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  const local = digits.startsWith("1") ? digits.slice(1) : digits;
  const d = local.slice(0, 10);
  if (d.length === 0) return "";
  if (d.length <= 3) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

export function PhoneInput({
  id,
  value,
  onChange,
  disabled,
  className,
}: {
  id?: string;
  /** Raw or formatted phone number. */
  value: string;
  /** Called with the number in E.164 form (+1XXXXXXXXXX), or "" when empty. */
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/\D/g, "");
    const local = (raw.startsWith("1") ? raw.slice(1) : raw).slice(0, 10);
    onChange(local.length > 0 ? `+1${local}` : "");
  };

  return (
    <div
      className={cn(
        "flex overflow-hidden rounded-sm border border-gray-900/15 bg-transparent outline-none transition-[border-color,box-shadow] duration-120 ease-out hover:border-gray-900/30 focus-within:border-gray-900 focus-within:ring-[3px] focus-within:ring-gray-900/10",
        disabled && "cursor-not-allowed bg-gray-900/[0.03]",
        className,
      )}
    >
      <span className="flex shrink-0 items-center border-r border-gray-200 px-3.5 text-sm text-gray-500" aria-hidden>
        +1
      </span>
      <input
        id={id}
        type="tel"
        name="tel"
        autoComplete="tel-national"
        inputMode="numeric"
        placeholder="(555) 555-5555"
        aria-label={id ? undefined : "Phone number"}
        disabled={disabled}
        value={formatUSPhone(value)}
        onChange={handleChange}
        className="block min-w-0 flex-1 bg-transparent px-3.5 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none disabled:cursor-not-allowed disabled:text-gray-500"
      />
    </div>
  );
}
