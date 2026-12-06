"use client";

import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";

// Formats as (XXX) XXX-XXXX
export function formatUSPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  // strip leading 1 if user typed it
  const local = digits.startsWith("1") ? digits.slice(1) : digits;
  const d = local.slice(0, 10);
  if (d.length === 0) return "";
  if (d.length <= 3) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

interface PhoneInputProps {
  /** Raw or formatted phone number. */
  value: string;
  /** Called with the number in E.164 form (+1XXXXXXXXXX), or "" when empty. */
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Field label. Hidden unless `isLabelVisible`, for callers that render their own. */
  label?: string;
  isLabelVisible?: boolean;
  description?: string;
}

/** A US phone number field: shows (XXX) XXX-XXXX, reports +1XXXXXXXXXX. */
export default function PhoneInput({
  value,
  onChange,
  disabled,
  label = "Phone number",
  isLabelVisible = false,
  description,
}: PhoneInputProps) {
  const handleChange = (next: string) => {
    const raw = next.replace(/\D/g, "");
    const local = raw.startsWith("1") ? raw.slice(1) : raw;
    const limited = local.slice(0, 10);
    // E.164 when something was typed, else empty.
    onChange(limited.length > 0 ? `+1${limited}` : "");
  };

  return (
    <TextInput
      type="tel"
      label={label}
      isLabelHidden={!isLabelVisible}
      description={description}
      htmlName="tel"
      autoComplete="tel"
      inputMode="tel"
      placeholder="(555) 555-5555"
      startIcon={
        <Text type="supporting" hasTabularNumbers>
          +1
        </Text>
      }
      isDisabled={disabled}
      value={formatUSPhone(value)}
      onChange={handleChange}
      width="100%"
    />
  );
}
