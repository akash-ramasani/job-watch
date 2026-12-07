"use client";

import type { FormEvent, ReactNode } from "react";
import { cardDescriptionCls, cardFooterCls, cardSurfaceCls, cardTitleCls, cn } from "./tokens";

// The one card. Heading (title, description, optional action on the right),
// a body, and an optional footer strip with the actions right-aligned. With
// onSubmit the card is the <form>, so Enter in any field submits it.
export function SectionCard({
  title,
  description,
  action,
  footer,
  onSubmit,
  className,
  bodyClassName,
  background,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  className?: string;
  bodyClassName?: string;
  /** Drawn behind the card's content, filling the card (a map, an illustration). */
  background?: ReactNode;
  children?: ReactNode;
}) {
  const inner = (
    <>
      {/* The background fills the heading and body, never the footer strip. */}
      <div className={cn("flex-1 px-4 py-6 sm:p-8", background && "relative")}>
        {background}
        <div className={cn(background && "relative")}>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className={cardTitleCls}>{title}</h2>
              {description && <p className={cardDescriptionCls}>{description}</p>}
            </div>
            {action && <div className="shrink-0">{action}</div>}
          </div>
          {children && <div className={cn("mt-8", bodyClassName)}>{children}</div>}
        </div>
      </div>
      {footer && (
        <div className={cn("flex flex-wrap items-center justify-end gap-x-6 gap-y-3 rounded-b-2xl px-4 py-4 sm:px-8", cardFooterCls)}>
          {footer}
        </div>
      )}
    </>
  );

  const surface = cn("flex flex-col overflow-hidden", background && "relative", cardSurfaceCls, className);
  if (onSubmit) return <form onSubmit={onSubmit} className={surface}>{inner}</form>;
  return <section className={surface}>{inner}</section>;
}
