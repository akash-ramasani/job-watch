"use client";

import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from "@headlessui/react";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn, inputCls } from "./tokens";

// A select that opens directly below its box, the same width, with an optional mark (a flag) before each option.
// The browser's own <select> menu opens over the box on macOS, with the chosen item lined up on top of it.
export type DropdownOption = { value: string; label?: string; mark?: ReactNode; hint?: string };

export function Dropdown({
  id,
  value,
  onChange,
  options,
  placeholder = "Select…",
  className,
  disabled,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: DropdownOption[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  const current = options.find((o) => o.value === value);
  return (
    <Listbox value={value} onChange={onChange} disabled={disabled}>
      <ListboxButton
        id={id}
        className={cn(inputCls, "relative flex h-[38px] items-center gap-2.5 pr-10 text-left data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60", className)}
      >
        {current?.mark && <span aria-hidden className="shrink-0 text-base leading-none">{current.mark}</span>}
        <span className={cn("truncate", !current && "text-gray-400")}>{current ? current.label ?? current.value : placeholder}</span>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-gray-400" />
      </ListboxButton>
      <ListboxOptions
        anchor="bottom start"
        transition
        className="z-50 mt-1.5 w-(--button-width) rounded-xl bg-white p-1 shadow-xl shadow-neutral-900/10 ring-1 ring-gray-200 [--anchor-gap:0px] [--anchor-max-height:18rem] focus:outline-none transition duration-100 ease-out data-closed:-translate-y-1 data-closed:opacity-0"
      >
        {options.map((o) => (
          <ListboxOption
            key={o.value}
            value={o.value}
            className="group flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-gray-900 select-none data-focus:bg-gray-100"
          >
            {o.mark !== undefined && <span aria-hidden className="w-5 shrink-0 text-center text-base leading-none">{o.mark}</span>}
            <span className="min-w-0 flex-1 truncate">
              {o.label ?? o.value}
              {o.hint && <span className="ml-2 text-xs text-gray-500">{o.hint}</span>}
            </span>
            <Check aria-hidden className="invisible size-4 shrink-0 text-gray-900 group-data-selected:visible" />
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  );
}
