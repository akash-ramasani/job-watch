// The site's motion tokens for scripts (Framer Motion), the same values as the CSS ones in src/index.css (the owner,
// 2026-12-13, after designmotionhq's four rules):
//   1. Ease-out by default; ease-in-out only for what travels across the window.
//   2. 120ms for hover and press, 200ms for menus and tooltips, 280ms for panels and dialogs. Exits are quicker than
//      entrances: 150ms for a menu, 200ms for a dialog.
//   3. Move with transform (x, y, scale), fade with opacity; never width, height, top or left.
//   4. Reduced motion keeps the fade and drops the travel: MotionConfig reducedMotion="user" in src/app/providers.tsx
//      does that for every Framer Motion animation.
import type { Transition } from "framer-motion";

export const EASE_OUT = [0.33, 1, 0.68, 1] as const;
export const EASE_IN_OUT = [0.65, 0, 0.35, 1] as const;

/** Seconds, as Framer Motion takes them. */
export const DUR = { press: 0.12, menu: 0.2, menuExit: 0.15, panel: 0.28, panelExit: 0.2 } as const;

/** A menu, a toast or a small popover: in over 200ms. */
export const menuIn: Transition = { duration: DUR.menu, ease: EASE_OUT };
/** Its exit: out over 150ms. */
export const menuOut: Transition = { duration: DUR.menuExit, ease: EASE_OUT };
/** A dialog or a panel: in over 280ms. */
export const panelIn: Transition = { duration: DUR.panel, ease: EASE_OUT };
/** Its exit: out over 200ms. */
export const panelOut: Transition = { duration: DUR.panelExit, ease: EASE_OUT };
