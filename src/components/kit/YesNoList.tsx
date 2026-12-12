"use client";

import { Check, X } from "lucide-react";
import { useState } from "react";
import { cn } from "./tokens";
import cards from "./YesNoCards.module.css";

// A list of Yes / No questions inside a card. No hairlines between them (the card already separates its groups): each
// question is a row that lights up under the pointer, answered with two small cards (YesNoCards below; they replaced
// the pill switch on 2026-12-11, after a trial on two questions). A question not answered yet has neither card
// chosen, so it stands out from the answered ones.
export type YesNoItem = { key: string; label: string; hint?: string };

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
          <YesNoCards name={`yn-${it.key}`} labelledBy={`yn-${it.key}`} value={value(it.key)} onChange={(a) => onChange(it.key, a)} />
        </div>
      ))}
    </div>
  );
}

// Yes with a tick, No with a cross, as on the pill switch they replaced (the owner, 2026-12-11).
const OPTIONS = [{ answer: "Yes", Icon: Check }, { answer: "No", Icon: X }] as const;

/**
 * Yes and No as two small cards, the size of the switch (YesNoCards.module.css). The one not chosen is a plain card;
 * the chosen one grows a notch at its top-left corner with its mark in it: a tick for Yes, a cross for No. Real radio buttons under the cards: the
 * arrow keys move between the two, and a screen reader says "1 of 2". Neither is checked until the question has an
 * answer.
 */
function YesNoCards({ name, value, onChange, labelledBy }: { name: string; value: string; onChange: (a: "Yes" | "No") => void; labelledBy: string }) {
  // The notch grows in only once the person has chosen here: an answer already saved is drawn at rest.
  const [live, setLive] = useState(false);
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className={cards.group}>
      {OPTIONS.map(({ answer, Icon }) => (
        <label key={answer} className={cards.card} data-live={live ? "" : undefined}>
          <span aria-hidden className={cards.outline}><span className={cards.shape} /></span>
          <input type="radio" name={name} value={answer} checked={value === answer} onChange={() => { setLive(true); onChange(answer); }} className={cards.input} />
          <span aria-hidden className={cards.badge}><Icon strokeWidth={3} /></span>
          <span className={cards.text}>{answer}</span>
        </label>
      ))}
    </div>
  );
}
