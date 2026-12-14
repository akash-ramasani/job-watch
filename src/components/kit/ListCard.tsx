"use client";

import type { ReactNode } from "react";
import { SectionCard } from "./SectionCard";
import { cardDivideCls, cardDividerCls, cn } from "./tokens";

// A card that holds a list (feeds, sync runs, users, invites, jobs): the one card (SectionCard) with its heading, and
// the rows edge to edge under a hairline, each row divided from the next by a hairline. Rows never draw boxes of
// their own (the rule in tokens.ts: nothing inside a card draws another card). With no rows, `empty` shows instead
// (an EmptyState).
export function ListCard({
  title,
  description,
  action,
  footer,
  empty,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  /** Shown in place of the list when it has no rows. */
  empty?: ReactNode;
  className?: string;
  /** ListRow elements; nothing (null, false, an empty array) shows `empty`. */
  children?: ReactNode;
}) {
  const hasRows = Array.isArray(children) ? children.flat().some(Boolean) : Boolean(children);
  return (
    <SectionCard title={title} description={description} action={action} footer={footer} className={className}>
      <div className={cn("-mx-4 -mb-6 border-t sm:-mx-8 sm:-mb-8", cardDividerCls)}>
        {hasRows ? <ul className={cn("divide-y", cardDivideCls)}>{children}</ul> : empty}
      </div>
    </SectionCard>
  );
}

/** One row of a ListCard: the card's side padding, 16px above and below, a faint tint under the pointer when it
 *  can be opened. Put the row's content in it as it is (a title and a muted line, figures, actions on the right). */
export function ListRow({
  children,
  onClick,
  selected = false,
  className,
}: {
  children: ReactNode;
  /** The whole row opens something (an application's details). */
  onClick?: () => void;
  selected?: boolean;
  className?: string;
}) {
  const cls = cn(
    "flex w-full items-center gap-4 px-4 py-4 text-left sm:px-8",
    onClick && "cursor-pointer transition-colors duration-120 ease-out hover:bg-gray-900/[0.02]",
    selected && "bg-gray-900/[0.03]",
    className,
  );
  return (
    <li>
      {onClick ? <button type="button" onClick={onClick} className={cls}>{children}</button> : <div className={cls}>{children}</div>}
    </li>
  );
}
