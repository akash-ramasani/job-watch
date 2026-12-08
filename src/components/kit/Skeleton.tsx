import type * as React from "react";
import type { ReactNode } from "react";
import { cardFooterCls, cardSurfaceCls, cn } from "./tokens";

// Loading skeletons, built from the same shells as the real components (the card surface, its padding, its grid,
// its footer strip, a field's label and 38px box, a list row), so a page keeps its shape while its data arrives and
// nothing moves when it does. The bars are the ink at 6%, breathing slowly; reduced motion keeps them still.

/** One grey bar or block. Give it the size of what it stands for. */
export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <span aria-hidden style={style} className={cn("block animate-pulse rounded-sm bg-gray-900/[0.06] motion-reduce:animate-none", className)} />;
}

/** A page's title block (PageHeader): a 36/48px heading and a 16px line under it. */
export function PageHeaderSkeleton({ actions = false }: { actions?: boolean }) {
  return (
    <section className="flex min-h-[96px] items-center justify-between gap-6 py-3">
      <div className="min-w-0 flex-1">
        <Skeleton className="h-10 w-56 lg:h-12" />
        <Skeleton className="mt-4 h-4 w-80 max-w-full" />
      </div>
      {actions && <Skeleton className="h-10 w-36 rounded-full" />}
    </section>
  );
}

/** A form field (FormField): its label, then the 38px box. `span` is the grid column class, as on the field. */
export function FieldSkeleton({ span = "sm:col-span-3", label = "w-28" }: { span?: string; label?: string }) {
  return (
    <div className={cn("col-span-full", span)}>
      <Skeleton className={cn("h-4", label)} />
      <Skeleton className="mt-2 h-[38px] w-full" />
    </div>
  );
}

/** A Yes / No question row (YesNoList): the question and the 136px switch. */
export function YesNoSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className="col-span-full -mx-3 flex flex-col gap-1">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-6 px-3 py-2.5">
          <Skeleton className={cn("h-4", i % 2 ? "w-72" : "w-96", "max-w-[60%]")} />
          <Skeleton className="h-10 w-[136px] rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** A group heading inside a card (GroupHeader): the hairline above, a title and a line. */
export function GroupSkeleton() {
  return (
    <div className="col-span-full border-t border-gray-900/10 pt-8">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="mt-2 h-4 w-72 max-w-full" />
    </div>
  );
}

/** A card (SectionCard / FormCard): title, description, a body on the six-column grid, and its footer strip. */
export function CardSkeleton({ children, footer = true, description = true }: { children?: ReactNode; footer?: boolean; description?: boolean }) {
  return (
    <div aria-hidden className={cn("flex flex-col overflow-hidden", cardSurfaceCls)}>
      <div className="flex-1 px-4 py-6 sm:p-8">
        <Skeleton className="h-6 w-48" />
        {description && <Skeleton className="mt-2 h-4 w-96 max-w-full" />}
        {children && <div className="mt-8 grid max-w-3xl grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-6">{children}</div>}
      </div>
      {footer && (
        <div className={cn("flex justify-end px-4 py-4 sm:px-8", cardFooterCls)}>
          <Skeleton className="h-10 w-40 rounded-full" />
        </div>
      )}
    </div>
  );
}

/** A list row: an icon or avatar tile, two lines, and what sits on the right (a tag, a button). */
export function RowSkeleton({ tile = "size-11", right = 2 }: { tile?: string; right?: number }) {
  return (
    <div className="flex items-center justify-between gap-4 px-6 py-4">
      <div className="flex min-w-0 items-center gap-4">
        <Skeleton className={cn("shrink-0", tile)} />
        <div className="min-w-0">
          <Skeleton className="h-4 w-44" />
          <Skeleton className="mt-2 h-3 w-64 max-w-full" />
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {right >= 1 && <Skeleton className="h-5 w-16" />}
        {right >= 2 && <Skeleton className="h-8 w-28 rounded-full" />}
      </div>
    </div>
  );
}

/** A list card (the Users page's invites and users): a header strip with a count, then rows. */
export function ListCardSkeleton({ rows = 3, tile, right }: { rows?: number; tile?: string; right?: number }) {
  return (
    <section aria-hidden className={cn("overflow-hidden", cardSurfaceCls)}>
      <div className="flex items-center justify-between border-b border-gray-900/10 px-6 py-5">
        <div>
          <Skeleton className="h-5 w-36" />
          <Skeleton className="mt-2 h-3 w-60" />
        </div>
        <Skeleton className="h-6 w-16" />
      </div>
      <div className="divide-y divide-gray-900/10">
        {Array.from({ length: rows }, (_, i) => <RowSkeleton key={i} tile={tile} right={right} />)}
      </div>
    </section>
  );
}
