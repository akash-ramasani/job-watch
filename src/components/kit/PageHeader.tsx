import type { ReactNode } from "react";
import { cn } from "./tokens";

// A page's title block, as v0-optimus-delta.vercel.app's section headings: Instrument Sans regular, 36px (48px from
// 1024px), tight tracking; a muted 16px line under it; optional actions.
export function PageHeader({ heading, subheading, actions, className }: { heading: ReactNode; subheading?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={cn("flex min-h-[96px] flex-col justify-center py-3", className)}>
      <h1 className="text-4xl font-normal tracking-tight text-gray-900 lg:text-5xl">{heading}</h1>
      {subheading ? <p className="mt-3 text-base text-gray-500">{subheading}</p> : null}
      {actions ? <div className="mt-4 flex flex-wrap items-center gap-2">{actions}</div> : null}
    </section>
  );
}
