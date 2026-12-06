"use client";

import type { ReactNode } from "react";
import { hintCls, labelCls } from "./tokens";

// One field: label, control, optional hint. `span` is its width in FormCard's
// six-column grid; `aside` is a counter or note on the right of the label row.
export function FormField({
  id,
  label,
  children,
  span = "sm:col-span-full",
  hint,
  aside,
}: {
  id: string;
  label: ReactNode;
  children: ReactNode;
  span?: string;
  hint?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className={span}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className={labelCls}>{label}</label>
        {aside !== undefined && aside !== null && <span className="shrink-0 text-xs tabular-nums text-gray-500">{aside}</span>}
      </div>
      <div className="mt-2">{children}</div>
      {hint && <p className={hintCls}>{hint}</p>}
    </div>
  );
}
