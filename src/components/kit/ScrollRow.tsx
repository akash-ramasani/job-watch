"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "./tokens";

// One row of tabs or pills that does not wrap. When they do not fit (a phone), the row scrolls sideways, and a
// round button shows on each side that has more of them; pressing it brings the next ones in. The item marked
// aria-current="true" is kept in view, so the tab a person is on is never off the edge.

/** Room kept beside an item brought into view, so it is not under a scroll button. */
const EDGE = 44;

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function ScrollRow({ children, className, rowClassName, current }: {
  children: ReactNode;
  className?: string;
  /** The row of items itself (its gap). */
  rowClassName?: string;
  /** Changes when another item becomes the current one (its key): that item is then brought into view. */
  current?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const left = el.scrollLeft > 1, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  }, []);

  // Which sides have more: after a scroll, when the row's box changes (a turned phone), and when what is in it
  // changes width (a count arriving).
  useEffect(() => {
    const el = scroller.current, inner = row.current;
    if (!el || !inner) return;
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    watch.observe(inner);
    el.addEventListener("scroll", measure, { passive: true });
    return () => { watch.disconnect(); el.removeEventListener("scroll", measure); };
  }, [measure]);

  // The current item in view: at once when the row first shows, smoothly when the person picks another. Only the
  // row is moved, never the page (scrollIntoView would move both).
  const shown = useRef(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    const item = el?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!el || !item) return;
    const box = el.getBoundingClientRect(), it = item.getBoundingClientRect();
    const start = it.left - box.left + el.scrollLeft, end = start + it.width;
    const max = el.scrollWidth - el.clientWidth;
    let to: number | null = null;
    if (start - EDGE < el.scrollLeft) to = start - EDGE;
    else if (end + EDGE > el.scrollLeft + el.clientWidth) to = end + EDGE - el.clientWidth;
    if (to !== null) el.scrollTo({ left: Math.min(max, Math.max(0, to)), behavior: shown.current && !reducedMotion() ? "smooth" : "auto" });
    shown.current = true;
  }, [current]);

  const move = (dir: -1 | 1) => {
    const el = scroller.current;
    if (el) el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: reducedMotion() ? "auto" : "smooth" });
  };

  // A button on the page's own colour, with a short fade behind it so the items slide under it and are not cut off.
  // Not in the tab order and hidden from a screen reader: the items themselves are reached with Tab, and the row
  // follows the focus.
  const button = (dir: -1 | 1) => (
    <div aria-hidden className={cn("pointer-events-none absolute inset-y-0 z-10 flex w-14 items-center from-page from-55% to-transparent", dir < 0 ? "left-0 justify-start bg-gradient-to-r" : "right-0 justify-end bg-gradient-to-l")}>
      <button
        type="button"
        tabIndex={-1}
        data-scroll={dir < 0 ? "left" : "right"}
        data-icon-motion={dir < 0 ? "back" : "forward"}
        onClick={() => move(dir)}
        className="pointer-events-auto flex size-8 items-center justify-center rounded-full border border-gray-900/15 bg-page text-gray-900 shadow-sm transition-colors hover:border-gray-900/30 hover:bg-gray-900/5 active:bg-gray-900/10"
      >
        {dir < 0 ? <ChevronLeft className="motion-icon size-4" /> : <ChevronRight className="motion-icon size-4" />}
      </button>
    </div>
  );

  return (
    <div className={cn("relative", className)}>
      <div ref={scroller} className="no-scrollbar overflow-x-auto overscroll-x-contain">
        <div ref={row} className={cn("flex w-max", rowClassName)}>{children}</div>
      </div>
      {more.left && button(-1)}
      {more.right && button(1)}
    </div>
  );
}
