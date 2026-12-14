import type { ReactNode } from "react";
import { PageHeader } from "./PageHeader";
import { cn } from "./tokens";

// A signed-in page: the page wrapper (24px above and below, 48px between blocks), its title block, then its content.
// Every page is built with it, so none can start its heading or its first card at a point of its own (the owner,
// 2026-12-13). The Dashboard is the one page without a title block (its hero is the heading) and does not use it.
export function Page({
  heading,
  subheading,
  actions,
  intro,
  children,
  className,
}: {
  heading: ReactNode;
  subheading?: ReactNode;
  /** Buttons or a switch beside the heading. */
  actions?: ReactNode;
  /** More lines under the subheading, inside the title block. */
  intro?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("page-wrapper", className)}>
      <PageHeader heading={heading} subheading={subheading} actions={actions}>{intro}</PageHeader>
      {children}
    </div>
  );
}
