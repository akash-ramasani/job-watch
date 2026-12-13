"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

// The popover a picker field opens (DateField's month calendar, MonthField's year of months): as wide as its field
// and starting at the same left edge, like the dropdowns (Dropdown.tsx), never narrower than a usable grid nor wider
// than the grid was designed at; closed by a click outside or Escape; opened upwards when there is no room below.

const MIN_WIDTH = 256;
const MAX_WIDTH = 352;
const GUTTER = 8;
// The gap between the field and the popover: the same 6px the dropdown lists open at.
const GAP = 6;

export type PopoverAnchor = { left: number; width: number; top?: number; bottom?: number };

/** `height`: about how tall the popover is, to decide whether it fits below the field. */
export function useFieldPopover(height: number) {
  const [isOpen, setIsOpen] = useState(false);
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  // Close on a click outside (the popover is portalled, so both roots count) or on Escape.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !popoverRef.current?.contains(target)) setIsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setIsOpen(false); };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  // Placed against the field in viewport terms, before paint, and again on any scroll or resize. It opens upwards
  // when there is not room below, and stays on screen near the right edge.
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, rect.width));
      const left = Math.max(GUTTER, Math.min(rect.left, window.innerWidth - width - GUTTER));
      const below = window.innerHeight - rect.bottom;
      const flip = below < height && rect.top > below;
      setAnchor(flip ? { left, width, bottom: window.innerHeight - rect.top + GAP } : { left, width, top: rect.bottom + GAP });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [isOpen, height]);

  return { isOpen, setIsOpen, anchor, rootRef, triggerRef, popoverRef, popoverId };
}

/** The muted buttons inside a picker's popover (arrows, Clear). */
export const GHOST_BTN_CLS = "text-gray-500 transition-colors hover:bg-black/[0.04] hover:text-gray-900";

/** The calendar mark at the right of a picker field. */
export const CALENDAR_ICON_PATH = "M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5";
