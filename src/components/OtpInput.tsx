"use client";

import { TextInput } from "@astryxdesign/core/TextInput";

interface OtpInputProps {
  value: string;
  /** Called with the digits typed so far (at most `length`). */
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  /** Field label. Hidden unless `isLabelVisible`, for callers that render their own. */
  label?: string;
  isLabelVisible?: boolean;
}

/**
 * The one-time code field: digits only, capped at `length`. One input, so
 * paste, SMS autofill (autocomplete="one-time-code") and screen readers work.
 */
export default function OtpInput({
  value,
  onChange,
  length = 6,
  disabled,
  label = "Verification code",
  isLabelVisible = false,
}: OtpInputProps) {
  return (
    <TextInput
      label={label}
      isLabelHidden={!isLabelVisible}
      value={value}
      onChange={(next) => onChange(next.replace(/\D/g, "").slice(0, length))}
      isDisabled={disabled}
      inputMode="numeric"
      autoComplete="one-time-code"
      placeholder={`${length}-digit code`}
      size="lg"
      width="100%"
      controlClassName="tabular-nums"
    />
  );
}
