"use client";

import type { ComponentType, ReactNode } from "react";
import { RadioCard } from "./RadioCard";
import { cn } from "./tokens";

// A set of RadioCards in a fieldset, exactly one selected. The fieldset names
// the group for screen readers and lets `disabled` switch every option off.
export interface RadioCardOption<T extends string> {
  id: T;
  title: string;
  description?: string;
  meta?: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  disabled?: boolean;
}

export function RadioCardGroup<T extends string>({
  legend,
  legendVisible = false,
  name,
  value,
  onChange,
  options,
  disabled = false,
  columns = "sm:grid-cols-2",
  variant = "card",
  className,
}: {
  legend: string;
  /** Show the legend as a label above the options (it is always in the DOM). */
  legendVisible?: boolean;
  name: string;
  value: T;
  onChange: (value: T) => void;
  options: RadioCardOption<T>[];
  disabled?: boolean;
  columns?: string;
  variant?: "card" | "pill";
  className?: string;
}) {
  return (
    <fieldset className={className} disabled={disabled}>
      <legend className={legendVisible ? "text-sm/6 font-medium text-gray-900" : "sr-only"}>{legend}</legend>
      <div className={cn(variant === "pill" ? "flex flex-wrap gap-1.5" : cn("grid grid-cols-1 gap-3", columns), legendVisible && "mt-2")}>
        {options.map((o) => (
          <RadioCard
            key={o.id}
            name={name}
            value={o.id}
            checked={value === o.id}
            onChange={(next) => onChange(next as T)}
            title={o.title}
            description={o.description}
            meta={o.meta}
            icon={o.icon}
            disabled={o.disabled}
            variant={variant}
          />
        ))}
      </div>
    </fieldset>
  );
}
