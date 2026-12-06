import type { ReactNode } from "react";
import { cn } from "./tokens";

// A page's title block: 28px bold heading, 14px subheading, optional actions.
export function PageHeader({ heading, subheading, actions, className }: { heading: ReactNode; subheading?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={cn("flex min-h-[96px] flex-col justify-center py-3", className)}>
      <h1 className="text-[28px] font-bold tracking-tight text-gray-950">{heading}</h1>
      {subheading ? <p className="mt-1.5 text-sm text-gray-500">{subheading}</p> : null}
      {actions ? <div className="mt-4 flex flex-wrap items-center gap-2">{actions}</div> : null}
    </section>
  );
}
