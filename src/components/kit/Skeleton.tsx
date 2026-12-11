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

/** A page's title block (PageHeader): the 40/48px heading line and the 24px line under it, 12px apart. */
export function PageHeaderSkeleton({ actions = false }: { actions?: boolean }) {
  return (
    <section className="flex min-h-[96px] items-center justify-between gap-6 py-3">
      <div className="min-w-0 flex-1">
        <Skeleton className="h-10 w-56 lg:h-12" />
        <div className="mt-3 flex h-6 items-center"><Skeleton className="h-4 w-[28rem] max-w-full" /></div>
      </div>
      {actions && <Skeleton className="h-10 w-36 rounded-full" />}
    </section>
  );
}

/** A form field (FormField): its label (on its 24px line), the box (38px, or `box` for a textarea), and its hint
 *  line if it has one. `span` is the grid column class, as on the field. */
export function FieldSkeleton({ span = "sm:col-span-3", label = "w-28", box = "h-[38px]", hint, hintLines = 1 }: { span?: string; label?: string; box?: string; hint?: string; hintLines?: number }) {
  return (
    <div className={cn("col-span-full", span)}>
      <div className="flex h-6 items-center"><Skeleton className={cn("h-4", label)} /></div>
      <Skeleton className={cn("mt-2 w-full", box)} />
      {hint && <div className="mt-2 flex h-4 items-center"><Skeleton className={cn("h-3", hint)} /></div>}
      {hintLines > 1 && <div className="flex h-4 items-center"><Skeleton className="h-3 w-48" /></div>}
    </div>
  );
}

/** A Yes / No question row (YesNoList): the question and its two cards (136 x 40px for the pair). */
export function YesNoSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className="col-span-full -mx-3 flex flex-col gap-1">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-6 px-3 py-2.5">
          <Skeleton className={cn("h-4", i % 2 ? "w-72" : "w-96", "max-w-[60%]")} />
          <div className="grid w-[136px] shrink-0 grid-cols-2 gap-2">
            <Skeleton className="h-10 rounded-[10px]" />
            <Skeleton className="h-10 rounded-[10px]" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A group heading inside a card (GroupHeader): the hairline above, its title (24px line) and line (20px). */
export function GroupSkeleton({ action, first = false }: { action?: string; first?: boolean }) {
  return (
    <div className={cn("col-span-full flex items-start justify-between gap-4", !first && "border-t border-gray-900/10 pt-8")}>
      <div>
        <div className="flex h-6 items-center"><Skeleton className="h-4 w-40" /></div>
        <div className="mt-0.5 flex h-5 items-center"><Skeleton className="h-3.5 w-72 max-w-full" /></div>
      </div>
      {action && <Skeleton className={cn("shrink-0", action)} />}
    </div>
  );
}

/** A card (SectionCard / FormCard): its title (28px line) and description (20px line), what sits on its right
 *  (`action`: a class giving its size), a body on the six-column grid, and its footer strip. */
export function CardSkeleton({ children, footer = true, description = true, descriptionLines = 1, action, title = "w-48" }: { children?: ReactNode; footer?: boolean; description?: boolean; descriptionLines?: number; action?: string; title?: string }) {
  return (
    <div aria-hidden className={cn("flex flex-col overflow-hidden", cardSurfaceCls)}>
      <div className="flex-1 px-4 py-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex h-7 items-center"><Skeleton className={cn("h-5", title)} /></div>
            {description && <div className="mt-1 flex h-5 items-center"><Skeleton className="h-3.5 w-96 max-w-full" /></div>}
            {description && descriptionLines > 1 && <div className="flex h-5 items-center"><Skeleton className="h-3.5 w-72 max-w-full" /></div>}
          </div>
          {action && <Skeleton className={cn("shrink-0", action)} />}
        </div>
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
export function RowSkeleton({ tile = "size-11", right = 2, className = "px-6 py-4" }: { tile?: string; right?: number; className?: string }) {
  return (
    <div className={cn("flex items-center justify-between gap-4", className)}>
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

/** A Jobs or Applications list row: px-6 py-5 with the 4px left accent, the company line (16px), the title (24px),
 *  the tags line (20px), and the buttons on the right (`right`: how many). */
export function JobRowSkeleton({ right = 1 }: { right?: number }) {
  return (
    <div className="border-l-4 border-transparent px-6 py-5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex h-4 items-center gap-2"><Skeleton className="h-3 w-20" /><Skeleton className="h-3 w-36" /></div>
          <div className="flex h-6 items-center"><Skeleton className="h-[18px] w-2/3 max-w-[520px]" /></div>
          <div className="mt-1.5 flex h-5 items-center gap-3"><Skeleton className="h-[18px] w-16" /><Skeleton className="h-3 w-24" /><Skeleton className="h-3 w-20" /></div>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {Array.from({ length: right }, (_, i) => <Skeleton key={i} className="h-[27px] w-24" />)}
        </div>
      </div>
    </div>
  );
}
