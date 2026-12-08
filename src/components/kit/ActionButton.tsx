"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "./tokens";

type Variant = "primary" | "secondary" | "danger" | "dangerOutline" | "ghost" | "link";

const base =
  "inline-flex items-center justify-center gap-1.5 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 focus-visible:ring-offset-2";

const variantCls: Record<Variant, string> = {
  primary: "bg-neutral-900 px-4 text-white shadow-md shadow-neutral-900/20 hover:bg-neutral-700 hover:shadow-lg hover:shadow-neutral-900/30",
  secondary: "border border-gray-200 bg-white px-3.5 text-gray-700 shadow-sm hover:bg-gray-900/[0.03]",
  danger: "bg-red-600 px-3.5 text-white shadow-sm hover:bg-red-700",
  dangerOutline: "px-3.5 text-red-600 ring-1 ring-inset ring-red-200 hover:bg-red-50",
  ghost: "px-2 font-medium text-gray-500 hover:text-gray-700",
  link: "rounded-md font-medium text-neutral-900 hover:text-neutral-600",
};

// Corners by height (radius in tokens.ts): 36px gets 10px, 40px and 44px get 12px like the text field.
const sizeCls = { sm: "h-9 px-3 rounded-[10px]", md: "h-10 rounded-xl", lg: "h-11 px-6 rounded-xl" } as const;

export function ActionButton({
  variant = "primary",
  size = "md",
  icon,
  loading = false,
  loadingLabel,
  disabled,
  className,
  children,
  type = "button",
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  variant?: Variant;
  size?: keyof typeof sizeCls;
  /** Shown before the label; a spinner replaces it while loading. */
  icon?: ReactNode;
  loading?: boolean;
  loadingLabel?: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      type={type}
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(base, variantCls[variant], variant !== "link" && sizeCls[size], className)}
    >
      {loading ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : icon}
      {loading ? (loadingLabel ?? children) : children}
    </button>
  );
}

/** A card's submit button. */
export function SubmitButton({ loading, disabled, label, loadingLabel }: { loading?: boolean; disabled?: boolean; label: string; loadingLabel?: string }) {
  return (
    <ActionButton type="submit" loading={loading} disabled={disabled} loadingLabel={loadingLabel ?? "Saving…"}>
      {label}
    </ActionButton>
  );
}
