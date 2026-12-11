"use client";

import { Check, X } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { cn } from "./tokens";
import cards from "./YesNoCards.module.css";

// A list of Yes / No questions inside a card. No hairlines between them (the card already separates its groups): each
// question is a row that lights up under the pointer, with a pill switch whose thumb slides to the answer. A question
// not answered yet shows no thumb at all, so it stands out from the answered ones.
// `cards`: the answer as two notched cards (YesNoCards below) in place of the switch. On trial for two of the Profile's
// common questions (the owner, 2026-12-11), to be kept, widened or taken back.
export type YesNoItem = { key: string; label: string; hint?: string; cards?: boolean };

export function YesNoList({
  items,
  value,
  onChange,
  className,
}: {
  items: YesNoItem[];
  value: (key: string) => string;
  onChange: (key: string, answer: "Yes" | "No") => void;
  className?: string;
}) {
  return (
    <div className={cn("col-span-full -mx-3 flex flex-col gap-1", className)}>
      {items.map((it) => (
        <div key={it.key} className="flex items-center justify-between gap-6 px-3 py-2.5 transition-colors hover:bg-gray-900/[0.02]">
          <div className="min-w-0 flex-1">
            <p id={`yn-${it.key}`} className="text-sm/6 text-gray-900">{it.label}</p>
            {it.hint && <p className="text-xs/5 text-gray-500">{it.hint}</p>}
          </div>
          {it.cards
            ? <YesNoCards name={`yn-${it.key}`} labelledBy={`yn-${it.key}`} value={value(it.key)} onChange={(a) => onChange(it.key, a)} />
            : <YesNoSwitch labelledBy={`yn-${it.key}`} value={value(it.key)} onChange={(a) => onChange(it.key, a)} />}
        </div>
      ))}
    </div>
  );
}

const OPTIONS = [
  { answer: "Yes", Icon: Check },
  { answer: "No", Icon: X },
] as const;

/**
 * Yes and No as two small cards, the size of the switch (YesNoCards.module.css). The one not chosen is a plain card;
 * the chosen one grows a notch at its top-left corner with the check in it. Real radio buttons under the cards: the
 * arrow keys move between the two, and a screen reader says "1 of 2". Neither is checked until the question has an
 * answer.
 */
function YesNoCards({ name, value, onChange, labelledBy }: { name: string; value: string; onChange: (a: "Yes" | "No") => void; labelledBy: string }) {
  // The notch grows in only once the person has chosen here: an answer already saved is drawn at rest.
  const [live, setLive] = useState(false);
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className={cards.group}>
      {OPTIONS.map(({ answer }) => (
        <label key={answer} className={cards.card} data-live={live ? "" : undefined}>
          <span aria-hidden className={cards.outline}><span className={cards.shape} /></span>
          <input type="radio" name={name} value={answer} checked={value === answer} onChange={() => { setLive(true); onChange(answer); }} className={cards.input} />
          <span aria-hidden className={cards.badge}><Check strokeWidth={3} /></span>
          <span className={cards.text}>{answer}</span>
        </label>
      ))}
    </div>
  );
}

function YesNoSwitch({ value, onChange, labelledBy }: { value: string; onChange: (a: "Yes" | "No") => void; labelledBy: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = OPTIONS.findIndex((o) => o.answer === value);
  // Arrow keys move between the two answers, as in any radio group.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next = at === 0 ? 1 : 0;
    onChange(OPTIONS[next].answer);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      onKeyDown={onKey}
      className="relative grid w-[136px] shrink-0 grid-cols-2 rounded-full bg-gray-900/10 p-1"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-gray-900 shadow-sm shadow-neutral-900/20 transition-all duration-200 ease-out",
          at < 0 ? "scale-90 opacity-0" : "opacity-100",
          at === 1 && "translate-x-full",
        )}
      />
      {OPTIONS.map(({ answer, Icon }, i) => {
        const on = at === i;
        return (
          <button
            key={answer}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on || (at < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(answer)}
            className={cn(
              "relative z-10 flex items-center justify-center gap-1.5 rounded-full py-1.5 text-sm font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 focus-visible:ring-offset-2",
              on ? "text-page" : "text-gray-900/60 hover:text-gray-900",
            )}
          >
            <Icon aria-hidden className={cn("size-3.5 transition-opacity", on ? "opacity-100" : "opacity-50")} strokeWidth={2.75} />
            {answer}
          </button>
        );
      })}
    </div>
  );
}
