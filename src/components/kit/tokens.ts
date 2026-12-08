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
export const cardSurfaceCls = "bg-white shadow-2xl shadow-neutral-900/[0.07] ring-1 ring-gray-200 rounded-2xl";

/** The hairline between a card's header, body, groups and footer. */
export const cardDividerCls = "border-gray-200";

/** The tinted strip a card's actions sit on. */
export const cardFooterCls = cn("border-t bg-gray-900/[0.02]", cardDividerCls);

/** A card's heading and subheading. One size, one weight, everywhere. */
export const cardTitleCls = "text-base/7 font-semibold text-gray-900";
export const cardDescriptionCls = "mt-1 text-sm/6 text-gray-500";

/** A group's heading inside a card (below a hairline): one step down from the card title. */
export const groupTitleCls = "text-sm/6 font-semibold text-gray-900";
export const groupDescriptionCls = "mt-0.5 text-sm/6 text-gray-500";

/**
 * Corner radius by height, so every control looks as round as the text field (12px corners at 38px). The same 12px
 * on a 20px badge or a 28px button reads as a pill. Something inside a padded box takes the box's radius minus the
 * padding (a list item in a menu with p-1: 12 - 4 = 8px).
 */
export const radius = {
  /** 36px and up: text fields, buttons, selects, 40px icon tiles. */
  control: "rounded-xl",
  /** 29 to 35px: small buttons, 32px icon buttons, chips. */
  small: "rounded-[10px]",
  /** 23 to 28px: compact buttons and tabs, 28px icon buttons; items inside a control with p-1. */
  compact: "rounded-lg",
  /** 17 to 22px: badges and counts. */
  badge: "rounded-md",
} as const;

/** One input style, everywhere. */
export const inputCls =
  "block w-full rounded-xl bg-white px-3.5 py-2 text-sm text-gray-900 outline outline-1 -outline-offset-1 outline-gray-300 placeholder:text-gray-400 transition-all focus:outline-2 focus:-outline-offset-2 focus:outline-neutral-900 focus:ring-4 focus:ring-neutral-900/10 disabled:cursor-not-allowed disabled:bg-gray-900/[0.03] disabled:text-gray-500";

/** The same box for text that wraps: 24px leading so lines do not crowd. */
export const textareaCls = cn(inputCls, "py-2.5 leading-6");

/** A field that cannot be changed: same box, visibly inert, still selectable. */
export const readOnlyInputCls = cn(inputCls, "cursor-not-allowed bg-gray-900/[0.03] text-gray-500");

export const labelCls = "block text-sm/6 font-medium text-gray-900";

/** A field's helper line. */
export const hintCls = "mt-2 text-xs text-gray-500";
