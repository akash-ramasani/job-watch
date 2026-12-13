"use client";

import { useId, useState, type InputHTMLAttributes, type KeyboardEvent } from "react";
import { cn, inputCls } from "./tokens";

// A text box that finishes what is being typed: the suggestion is shown in grey right after the typing, and Tab
// (or the right arrow at the end of the text) takes it. No list opens. For the Profile's State box (the owner,
// 2026-12-12): "cal" shows "ifornia" in grey; "ny" shows "New York" beside it.
//
// `suggest` gives the whole text the typing is heading for and, when that text starts with the typing, the part
// still to come (`rest`); with no `rest` the suggestion is shown beside the typing, after an arrow.

export interface Suggestion {
  /** What the box holds once the suggestion is taken. */
  name: string;
  /** The letters the suggestion adds after the typing, or null when it does not start with the typing. */
  rest: string | null;
}

export function SuggestInput({
  value,
  onChange,
  suggest,
  className,
  onKeyDown,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onChange: (value: string) => void;
  suggest: (typed: string) => Suggestion | null;
}) {
  // Suggestions only while the person is in the box: a saved value is not second-guessed on a page just opened.
  const [active, setActive] = useState(false);
  const hint = active ? suggest(value) : null;
  const hintId = useId();

  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || !hint) return;
    const el = e.currentTarget;
    const atEnd = el.selectionStart === value.length && el.selectionEnd === value.length;
    if ((e.key === "Tab" && !e.shiftKey) || (e.key === "ArrowRight" && atEnd)) {
      // Tab takes the suggestion and stays in the box; the next Tab moves on.
      e.preventDefault();
      onChange(hint.name);
    }
  };

  return (
    <div className="relative">
      <input
        type="text"
        autoComplete="off"
        {...props}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={keyDown}
        onFocus={(e) => { setActive(true); props.onFocus?.(e); }}
        onBlur={(e) => { setActive(false); props.onBlur?.(e); }}
        aria-autocomplete="inline"
        aria-describedby={hint ? hintId : undefined}
        className={cn(inputCls, hint && "pr-14", className)}
      />
      {/* Said, not shown: the grey text below is only drawn. */}
      <span id={hintId} className="sr-only" aria-live="polite">{hint ? `Suggestion: ${hint.name}. Press Tab to use it.` : ""}</span>
      {hint && (
        // Drawn over the box in the box's own type and padding: the typing itself is invisible here, so the grey
        // text starts exactly where it ends.
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center overflow-hidden border border-transparent px-3.5 text-sm whitespace-pre">
          <span className="invisible">{value}</span>
          <span className="text-gray-400">{hint.rest ?? `  →  ${hint.name}`}</span>
          <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 border border-gray-900/10 px-1.5 py-0.5 font-mono text-[10px]/3 uppercase tracking-widest text-gray-500">Tab</kbd>
        </div>
      )}
    </div>
  );
}
