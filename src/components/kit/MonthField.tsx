"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { cardDividerCls, cn, inputCls } from "./tokens";
import { CALENDAR_ICON_PATH, GHOST_BTN_CLS, useFieldPopover } from "./useFieldPopover";
import { MONTHS, MONTH_NAMES, formatMonthYear, parseMonthYear, yearIn } from "../../lib/monthYear";

// A month of a year, picked from a popover: DateField's field and popover (the same box, calendar mark, arrows,
// chosen cell in ink, Clear and a jump to now), with a year of twelve months where DateField has a month of days.
// For a school's Start and End on the Profile page (the owner, 2026-12-12), which were typed as free text.
//
// The value is text, "Aug 2024" (lib/monthYear.ts): what the accounts already hold and what the server reads.
// Something saved before the picker that names no month ("2024", "Present") is shown as it is until a month is
// picked or it is cleared.

export function MonthField({
  id,
  value = "",
  onChange,
  placeholder = "Month, year",
  disabled,
  className,
  clearable = true,
  present = false,
}: {
  id?: string;
  /** "Aug 2024", or empty for none. */
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Offer a Clear button. */
  clearable?: boolean;
  /** Offer "Present" in place of a month: the End of a job the person is still in (the resume editor). */
  present?: boolean;
}) {
  const { isOpen, setIsOpen, anchor, rootRef, triggerRef, popoverRef, popoverId } = useFieldPopover(300);
  const chosen = parseMonthYear(value);
  const [viewYear, setViewYear] = useState(() => chosen?.year ?? yearIn(value) ?? new Date().getFullYear());
  const now = new Date();
  const shown = chosen ? formatMonthYear(chosen) : value.trim();

  const toggle = () => {
    // Reopen on the chosen month's year, not wherever paging left it.
    if (!isOpen) setViewYear(chosen?.year ?? yearIn(value) ?? new Date().getFullYear());
    setIsOpen((open) => !open);
  };
  const pick = (month: number, year: number) => { onChange(formatMonthYear({ month, year })); setIsOpen(false); };
  const arrowCls = cn("inline-flex size-8 items-center justify-center rounded-sm disabled:cursor-not-allowed disabled:opacity-30", GHOST_BTN_CLS);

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
        className={cn(inputCls, "flex h-[38px] items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60", !shown && "text-gray-400")}
      >
        <span className="truncate">{shown || placeholder}</span>
        <svg className="size-5 shrink-0 text-gray-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d={CALENDAR_ICON_PATH} />
        </svg>
      </button>

      {/* Portalled, as DateField's: the cards clip their contents. */}
      {isOpen && anchor && createPortal(
        <div
          ref={popoverRef}
          id={popoverId}
          role="dialog"
          aria-label="Choose a month"
          style={{ position: "fixed", left: anchor.left, top: anchor.top, bottom: anchor.bottom, width: anchor.width }}
          className="z-50 border border-gray-900/10 bg-page p-4 shadow-lg"
        >
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold tabular-nums text-gray-900" aria-live="polite">{viewYear}</h3>
            <div className="ml-auto flex items-center gap-1">
              <button type="button" onClick={() => setViewYear((y) => y - 1)} disabled={viewYear <= 1900} className={arrowCls} aria-label="Previous year">
                <svg className="size-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
              </button>
              <button type="button" onClick={() => setViewYear((y) => y + 1)} disabled={viewYear >= 2100} className={arrowCls} aria-label="Next year">
                <svg className="size-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" /></svg>
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-4 gap-1">
            {MONTHS.map((label, month) => {
              const isSelected = chosen?.month === month && chosen.year === viewYear;
              const isNow = now.getMonth() === month && now.getFullYear() === viewYear;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => pick(month, viewYear)}
                  aria-pressed={isSelected}
                  aria-current={isNow ? "date" : undefined}
                  aria-label={`${MONTH_NAMES[month]} ${viewYear}`}
                  className={cn(
                    "flex h-10 cursor-pointer items-center justify-center rounded-sm text-sm font-medium transition-colors",
                    isSelected
                      ? "bg-gray-900 text-white shadow-sm hover:bg-black"
                      : isNow
                        ? "font-semibold text-gray-900 ring-1 ring-inset ring-gray-900/30 hover:bg-black/[0.04]"
                        : "text-gray-700 hover:bg-black/[0.04]",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* No echo of the chosen month here, as DateField has of its date: at the width of a Start or End box it
              was cut to "May 2…" beside the two buttons, and the field just above already shows it. */}
          <div className={cn("mt-3 flex items-center gap-1 border-t pt-3", cardDividerCls)}>
            {shown && clearable && (
              <button type="button" onClick={() => { onChange(""); setIsOpen(false); }} className={cn("-ml-3 inline-flex items-center rounded-sm px-3 py-1.5 text-sm font-semibold", GHOST_BTN_CLS)}>
                Clear
              </button>
            )}
            {present ? (
              <button
                type="button"
                onClick={() => { onChange("Present"); setIsOpen(false); }}
                aria-pressed={/^present$/i.test(value.trim())}
                className={cn(
                  "-mr-3 ml-auto inline-flex items-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-semibold transition-colors",
                  /^present$/i.test(value.trim()) ? "bg-gray-900 text-white hover:bg-black" : "text-gray-900 hover:bg-black/[0.04]",
                )}
              >
                Present
              </button>
            ) : (
              <button
                type="button"
                onClick={() => pick(now.getMonth(), now.getFullYear())}
                className="-mr-3 ml-auto inline-flex items-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-semibold text-gray-900 transition-colors hover:bg-black/[0.04]"
              >
                This month
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
