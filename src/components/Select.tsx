"use client";

import type { ChangeEvent, ChangeEventHandler } from "react";
import { Selector } from "@astryxdesign/core/Selector";

export type SelectOption = string | { label: string; value: string };

interface SelectProps {
  id?: string;
  name?: string;
  value: string;
  /** Receives a change event whose `target` carries `name` and `value`, like a native select's. */
  onChange: ChangeEventHandler<HTMLSelectElement>;
  options: SelectOption[];
  disabled?: boolean;
  className?: string;
  /** Visible field label. Without it the field is labelled by `name`/`id`, visually hidden. */
  label?: string;
  description?: string;
}

/** A single-choice dropdown on Astryx's Selector, with the old native-select props. */
export default function Select({
  id,
  name,
  value,
  onChange,
  options,
  disabled = false,
  className = "",
  label,
  description,
}: SelectProps) {
  const items = options.map((o) => (typeof o === "string" ? { label: o, value: o } : o));
  const emptyOption = items.find((o) => o.value === "");

  const handleChange = (next: string | null) => {
    const target = { name: name ?? id ?? "", value: next ?? "", id: id ?? "" };
    // Callers read e.target.name / e.target.value, as they did with the native select.
    onChange({ target, currentTarget: target } as unknown as ChangeEvent<HTMLSelectElement>);
  };

  return (
    <Selector
      label={label ?? name ?? id ?? "Select"}
      isLabelHidden={!label}
      description={description}
      options={items}
      value={value === "" && !emptyOption ? undefined : value}
      placeholder={emptyOption?.label}
      onChange={handleChange}
      isDisabled={disabled}
      htmlName={name}
      width="100%"
      containerClassName={className || undefined}
    />
  );
}
