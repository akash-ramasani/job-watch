// The class tokens every surface on the profile/settings pages is built from.
// Ported from RunnSmart's container kit (runnsmart-app src/components/kit), on
// JobWatch's colours: indigo for the brand where RunnSmart uses its green.
//
// The rule they encode: a card does not get to invent its own edge. ONE card
// surface, and nothing inside a card draws another card (that was the stacked
// "layers" on the Profile page: a shadowed card holding bordered cards holding
// inputs). Inside a card, groups are separated by a hairline, never a box.

import clsx, { type ClassValue } from "clsx";

export const cn = (...v: ClassValue[]): string => clsx(v);

/** The one card surface. rounded-2xl at every width (the page pads the card on phones). */
// v0-optimus-delta.vercel.app's panel (2026-12-07): the page colour with a 10% ink hairline, square, no shadow.
export const cardSurfaceCls = "bg-page border border-gray-900/10 transition-colors duration-120 ease-out hover:border-gray-900/20";

/** The hairline between a card's header, body, groups and footer. */
export const cardDividerCls = "border-gray-900/10";

/** The same hairline between a list's rows, with divide-y. In Tailwind 4 the divider takes each row's own border
 *  colour, which is the ink unless set: a border colour on the list itself (cardDividerCls) does not reach it. */
export const cardDivideCls = "divide-gray-900/10";

/** The tinted strip a card's actions sit on. */
export const cardFooterCls = cn("border-t bg-gray-900/[0.02]", cardDividerCls);

/** A card's heading and subheading. One size, one weight, everywhere. */
export const cardTitleCls = "text-lg/7 font-medium text-gray-900";
export const cardDescriptionCls = "mt-1 text-sm/5 text-gray-500";

/** A group's heading inside a card (below a hairline): one step down from the card title. */
export const groupTitleCls = "text-base/6 font-medium text-gray-900";
export const groupDescriptionCls = "mt-0.5 text-sm/5 text-gray-500";

/** A section label: JetBrains Mono, 12px, uppercase, wide tracking, muted ("PRICING", "WHAT PEOPLE SAY"). */
export const eyebrowCls = "font-mono text-xs uppercase tracking-widest text-gray-500";

/**
 * Corner radius by height, so every control looks as round as the text field (12px corners at 38px). The same 12px
 * on a 20px badge or a 28px button reads as a pill. Something inside a padded box takes the box's radius minus the
 * padding (a list item in a menu with p-1: 12 - 4 = 8px).
 */
export const radius = {
  /** Buttons: pills, as the reference's "Start free trial" and "Watch demo". */
  control: "rounded-full",
  /** Fields: a hairline 2px corner (the reference's --radius .25rem, less 2px, as its inputs). */
  small: "rounded-sm",
  /** Tabs and items inside a box. */
  compact: "rounded-none",
  /** Tags and counts: square, as the reference's "SOC 2" and "Save 17%". */
  badge: "rounded-none",
} as const;

/** One input style, everywhere. */
// The reference's (shadcn) input on its tokens: transparent, a 15% ink border, 2px corners, ink and a 3px ring on focus.
export const inputCls =
  "block w-full rounded-sm border border-gray-900/15 bg-transparent px-3.5 py-2 text-sm text-gray-900 outline-none placeholder:text-gray-400 transition-[border-color,box-shadow] duration-120 ease-out hover:border-gray-900/30 focus:border-gray-900 focus:ring-[3px] focus:ring-gray-900/10 disabled:cursor-not-allowed disabled:bg-gray-900/[0.03] disabled:text-gray-500";

/** The same box for text that wraps: 24px leading so lines do not crowd. */
export const textareaCls = cn(inputCls, "py-2.5 leading-6");

/** A field that cannot be changed: same box, visibly inert, still selectable. */
export const readOnlyInputCls = cn(inputCls, "cursor-not-allowed bg-gray-900/[0.03] text-gray-500");

export const labelCls = "block text-sm/6 font-medium text-gray-900";

/** A field's helper line. */
export const hintCls = "mt-2 text-xs text-gray-500";
