import type { ReactNode } from "react";
import { cn } from "./tokens";

// A page's title block, the same on every signed-in page (the owner, 2026-12-13: the headings started at different
// heights and sizes). Instrument Sans regular, 36px (48px from 1024px), tight tracking; a muted 16px line under it;
// anything else under that (children); actions on the right from 768px, level with the heading, and under the text on
// phones. The heading's top never depends on what is under it: the block is top-aligned, not centred in a fixed
// height, so it starts 12px into the block on every page. The page's content follows the page wrapper's 48px gap.
export function PageHeader({
  heading,
  subheading,
  actions,
  children,
  className,
}: {
  heading: ReactNode;
  subheading?: ReactNode;
  /** Buttons or a switch beside the heading (New invite, the Jobs time window). */
  actions?: ReactNode;
  /** More lines under the subheading (the Jobs page's hidden companies). */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex flex-col gap-4 py-3 md:flex-row md:items-start md:justify-between md:gap-6", className)}>
      <div className="min-w-0">
        <h1 className="text-4xl font-normal tracking-tight text-gray-900 lg:text-5xl">{heading}</h1>
        {subheading ? <p className="mt-3 text-base text-gray-500">{subheading}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 md:min-h-10 lg:min-h-12">{actions}</div> : null}
    </section>
  );
}
