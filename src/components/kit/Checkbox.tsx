"use client";

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "./tokens";

// A checkbox with its label (and an optional description under it). The box is
// a real <input type="checkbox">, drawn with appearance-none so it looks the
// same in every browser; the tick is an icon laid over it. The label wraps
// nothing: it points at the input with htmlFor, so the whole text is clickable.
export const Checkbox = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode; description?: ReactNode }
>(function Checkbox({ id, label, description, className, ...props }, ref) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const descriptionId = `${inputId}-description`;
  return (
    <div className={cn("flex gap-3", className)}>
      <div className="flex h-6 shrink-0 items-center">
        <div className="group/box grid size-4 grid-cols-1">
          <input
            ref={ref}
            id={inputId}
            type="checkbox"
            aria-describedby={description ? descriptionId : undefined}
            {...props}
            className="col-start-1 row-start-1 appearance-none rounded-sm border border-gray-900/30 bg-transparent transition-colors checked:border-neutral-900 checked:bg-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:cursor-not-allowed disabled:border-gray-300 disabled:bg-gray-100 forced-colors:appearance-auto"
          />
          <Check
            aria-hidden
            strokeWidth={3}
            className="pointer-events-none col-start-1 row-start-1 size-3 self-center justify-self-center text-white opacity-0 group-has-checked/box:opacity-100 group-has-disabled/box:text-gray-400"
          />
        </div>
      </div>
      <div className="text-sm/6">
        <label htmlFor={inputId} className="font-medium text-gray-900">{label}</label>
        {description && <p id={descriptionId} className="text-gray-500">{description}</p>}
      </div>
    </div>
  );
});
