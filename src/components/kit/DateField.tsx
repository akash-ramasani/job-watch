"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cardDividerCls, cn, inputCls } from "./tokens";

// A month calendar in a popover, ported from Runn Smart's kit DateField (itself from ProShore's FormDatePicker):
// the month grid, previous / next month, Clear and Today, and a flip upwards when there is no room below. Without
// its translations, range band and marked day, and in this site's colours (black for the chosen day).
//
// Dates are calendar dates, not instants: YYYY-MM-DD is read and written in local terms. new Date("2027-08-14") is
// UTC midnight, the day before anywhere west of UTC.

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
// The calendar is as wide as its field and starts at the same left edge, like the dropdowns (Dropdown.tsx), never
// narrower than a usable grid nor wider than the grid was designed at.
const MIN_WIDTH = 256;
const MAX_WIDTH = 352;
const GUTTER = 8;
// The gap between the field and the calendar: the same 6px the dropdown lists open at.
const GAP = 6;
const GHOST_BTN_CLS = "text-gray-500 transition-colors hover:bg-black/[0.04] hover:text-gray-900";

type Anchor = { left: number; width: number; top?: number; bottom?: number };
type DayCell = { date: string; isToday: boolean; isSelected: boolean; isCurrentMonth: boolean; isDisabled: boolean };

function fmtYmd(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseYmdLocal(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map((s) => parseInt(s, 10));
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

/** Monday first, so the weekend sits together at the end. */
const weekdayMon0 = (date: Date) => (date.getDay() + 6) % 7;

function addDays(date: Date, n: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

/** Always six rows: a grid that changes height between months makes the popover jump under the pointer. */
function getMonthGrid(year: number, month: number, selected: string, min?: string, max?: string): DayCell[] {
  const today = fmtYmd(new Date());
  const first = new Date(year, month, 1);
  const start = addDays(first, -weekdayMon0(first));
  return Array.from({ length: 42 }, (_, i) => {
    const d = addDays(start, i);
    const ymd = fmtYmd(d);
    return {
      date: ymd,
      isToday: ymd === today,
      isSelected: !!selected && ymd === selected,
      isCurrentMonth: d.getMonth() === month,
      // YYYY-MM-DD compares as text.
      isDisabled: Boolean((min && ymd < min) || (max && ymd > max)),
    };
  });
}

/** Whether any day of a month can be picked, so the arrows stop at the edges of the range. */
function monthOverlaps(year: number, month: number, min?: string, max?: string): boolean {
  const firstDay = fmtYmd(new Date(year, month, 1));
  const lastDay = fmtYmd(new Date(year, month + 1, 0));
  return !(min && lastDay < min) && !(max && firstDay > max);
}

function formatDisplay(value: string, placeholder: string): string {
  if (!value) return placeholder;
  const parsed = parseYmdLocal(value);
  if (Number.isNaN(parsed.getTime())) return placeholder;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(parsed);
}

export function DateField({
  id,
  value = "",
  onChange,
  placeholder = "Select a date",
  disabled,
  className,
  min,
  max,
  clearable = true,
}: {
  id?: string;
  /** YYYY-MM-DD, or empty for none. */
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Earliest pickable day, YYYY-MM-DD. */
  min?: string;
  /** Latest pickable day, YYYY-MM-DD. */
  max?: string;
  /** Offer a Clear button. */
  clearable?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [viewDate, setViewDate] = useState(() => {
    const initial = value ? parseYmdLocal(value) : new Date();
    return new Date(initial.getFullYear(), initial.getMonth(), 1);
  });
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
      const flip = below < 380 && rect.top > below;
      setAnchor(flip ? { left, width, bottom: window.innerHeight - rect.top + GAP } : { left, width, top: rect.bottom + GAP });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [isOpen]);

  const days = useMemo(() => getMonthGrid(viewDate.getFullYear(), viewDate.getMonth(), value, min, max), [value, viewDate, min, max]);
  const canGoBack = monthOverlaps(viewDate.getFullYear(), viewDate.getMonth() - 1, min, max);
  const canGoForward = monthOverlaps(viewDate.getFullYear(), viewDate.getMonth() + 1, min, max);
  const todayYmd = fmtYmd(new Date());
  const todayAllowed = !(min && todayYmd < min) && !(max && todayYmd > max);
  const monthLabel = viewDate.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const toggle = () => {
    if (!isOpen) {
      // Reopen on the chosen date's month, not wherever paging left it.
      const next = value ? parseYmdLocal(value) : new Date();
      setViewDate(new Date(next.getFullYear(), next.getMonth(), 1));
    }
    setIsOpen((open) => !open);
  };
  const arrowCls = cn("inline-flex size-8 items-center justify-center rounded-[10px] disabled:cursor-not-allowed disabled:opacity-30", GHOST_BTN_CLS);

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        id={id}
        type="button"
        ref={triggerRef}
        onClick={toggle}
        disabled={disabled}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-controls={popoverId}
        className={cn(inputCls, "flex h-[38px] items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60", !value && "text-gray-400")}
      >
        <span className="truncate">{formatDisplay(value, placeholder)}</span>
        <svg className="size-5 shrink-0 text-gray-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5" />
        </svg>
      </button>

      {/* Portalled: the cards clip their contents (overflow-hidden), and a calendar drawn in place was cut off at the
          card's bottom edge. */}
      {isOpen && anchor && createPortal(
        <div
          ref={popoverRef}
          id={popoverId}
          role="dialog"
          style={{ position: "fixed", left: anchor.left, top: anchor.top, bottom: anchor.bottom, width: anchor.width }}
          className="z-50 rounded-xl border border-gray-200 bg-white p-4 shadow-xl shadow-neutral-900/10"
        >
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-gray-900">{monthLabel}</h3>
            <div className="ml-auto flex items-center gap-1">
              <button type="button" onClick={() => setViewDate((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1))} disabled={!canGoBack} className={arrowCls} aria-label="Previous month">
                <svg className="size-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
              </button>
              <button type="button" onClick={() => setViewDate((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1))} disabled={!canGoForward} className={arrowCls} aria-label="Next month">
                <svg className="size-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" /></svg>
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-7 gap-1 text-center text-xs font-medium uppercase tracking-wide text-gray-400">
            {WEEKDAYS.map((weekday, index) => <span key={`${weekday}-${index}`} className="py-1">{weekday}</span>)}
          </div>

          <div className="mt-2 grid grid-cols-7 gap-1">
            {days.map((day) => (
              <button
                key={day.date}
                type="button"
                onClick={() => { onChange(day.date); setIsOpen(false); }}
                disabled={day.isDisabled}
                aria-pressed={day.isSelected}
                aria-current={day.isToday ? "date" : undefined}
                className={cn(
                  "flex aspect-square cursor-pointer items-center justify-center rounded-[10px] text-sm font-medium transition-colors",
                  day.isDisabled && "cursor-not-allowed opacity-30 hover:bg-transparent",
                  day.isSelected
                    ? "bg-gray-900 text-white shadow-sm hover:bg-black"
                    : day.isToday
                      ? "font-semibold text-gray-900 ring-1 ring-inset ring-gray-900/30 hover:bg-black/[0.04]"
                      : day.isCurrentMonth
                        ? "text-gray-700 hover:bg-black/[0.04]"
                        : "text-gray-300 hover:bg-black/[0.04]",
                )}
              >
                {Number(day.date.slice(-2))}
              </button>
            ))}
          </div>

          <div className={cn("mt-3 flex items-center justify-between gap-3 border-t pt-3", cardDividerCls)}>
            <span className="min-w-0 truncate text-sm text-gray-500">{value ? formatDisplay(value, placeholder) : "No date selected"}</span>
            <div className="flex items-center gap-1">
              {value && clearable && (
                <button type="button" onClick={() => { onChange(""); setIsOpen(false); }} className={cn("inline-flex items-center rounded-[10px] px-3 py-1.5 text-sm font-semibold", GHOST_BTN_CLS)}>
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const today = new Date();
                  setViewDate(new Date(today.getFullYear(), today.getMonth(), 1));
                  onChange(fmtYmd(today));
                  setIsOpen(false);
                }}
                disabled={!todayAllowed}
                className="inline-flex items-center rounded-[10px] px-3 py-1.5 text-sm font-semibold text-gray-900 transition-colors hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
              >
                Today
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
