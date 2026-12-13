"use client";

import { useId, type ComponentType, type ReactNode } from "react";
import { CheckCircle2 } from "lucide-react";
import { cn } from "./tokens";

// ONE selectable option, after RunnSmart's RadioCard. A real <input
// type="radio"> stretched invisibly over its <label>: arrow keys move between
// options of a group, a screen reader says "2 of 4", and every visual state
// hangs off has-checked / has-focus-visible, so it is right on first paint.
//
// card  a full option with room for a description (the default).
// pill  one line, for a filter or a long list of short choices.
export interface RadioCardProps {
  name: string;
  value: string;
  checked: boolean;
  onChange: (value: string) => void;
  title: string;
  description?: string;
  meta?: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  disabled?: boolean;
  variant?: "card" | "pill";
  className?: string;
}

export function RadioCard({ name, value, checked, onChange, title, description, meta, icon: Icon, disabled, variant = "card", className }: RadioCardProps) {
  const descriptionId = useId();

  const input = (
    <input
      type="radio"
      name={name}
      value={value}
      checked={checked}
      disabled={disabled}
      onChange={() => onChange(value)}
      aria-describedby={variant === "card" && description ? descriptionId : undefined}
      className="absolute inset-0 size-full cursor-pointer appearance-none rounded-[inherit] focus:outline-none disabled:cursor-not-allowed"
    />
  );

  if (variant === "pill") {
    return (
      <label
        className={cn(
          "relative inline-flex cursor-pointer items-center rounded-sm px-3 py-1.5 text-[13px] font-medium transition-colors outline-neutral-900",
          "bg-gray-900/[0.04] text-gray-600 hover:bg-gray-900/[0.07]",
          "has-checked:bg-gray-900 has-checked:text-white",
          "has-focus-visible:outline-2 has-focus-visible:outline-offset-2",
          "has-disabled:cursor-not-allowed has-disabled:opacity-50",
          className,
        )}
      >
        {input}
        {title}
      </label>
    );
  }

  return (
    <label
      aria-label={title}
      className={cn(
        "group relative flex cursor-pointer gap-3 border p-4 outline-neutral-900 transition-colors duration-120 ease-out",
        "border-gray-200 hover:bg-gray-900/[0.02]",
        "has-checked:border-neutral-900 has-checked:bg-neutral-900/[0.06] has-checked:outline-2 has-checked:-outline-offset-2",
        "has-focus-visible:outline-2 has-focus-visible:outline-offset-2",
        "has-disabled:cursor-not-allowed has-disabled:opacity-40",
        className,
      )}
    >
      {input}
      {Icon && <Icon className="mt-0.5 size-5 shrink-0 self-start text-gray-400 transition-colors group-has-checked:text-neutral-900" />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="block text-sm font-medium text-gray-900 group-has-checked:text-neutral-900">{title}</span>
          <CheckCircle2 aria-hidden className="invisible size-5 shrink-0 text-neutral-900 group-has-checked:visible" />
        </span>
        {description && <span id={descriptionId} className="mt-1 block text-sm text-gray-500">{description}</span>}
        {meta && <span className="mt-6 block text-sm font-medium text-gray-900">{meta}</span>}
      </span>
    </label>
  );
}
