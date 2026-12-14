"use client";

import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "./tokens";

/** The kinds of icon motion (src/index.css, "Icon motion on buttons"). */
export type IconMotion = "forward" | "back" | "external" | "download" | "upload" | "add" | "refresh" | "copy" | "delete" | "close" | "profile" | "settings" | "logout" | "press";

type Variant = "primary" | "secondary" | "danger" | "dangerOutline" | "ghost" | "link";

const base =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[color,background-color,border-color,opacity,transform,translate,scale] duration-120 ease-out disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-gray-900/50";

const variantCls: Record<Variant, string> = {
  // v0-optimus-delta.vercel.app's buttons: the black pill and the outline pill.
  primary: "bg-gray-900 px-6 text-page hover:bg-gray-900/90",
  secondary: "border border-gray-900/20 bg-transparent px-6 text-gray-900 hover:bg-gray-900/5",
  danger: "bg-red-600 px-6 text-white hover:bg-red-600/90",
  dangerOutline: "border border-red-600/30 px-6 text-red-700 hover:bg-red-600/5",
  ghost: "px-3 text-gray-900/70 hover:text-gray-900",
  link: "rounded-none text-gray-900 underline-offset-4 hover:underline",
};

// The reference's heights: 32px (its header pill), 40px, 56px (its hero buttons, 16px text).
const sizeCls = { sm: "h-8 px-4", md: "h-10", lg: "h-14 px-8 text-base" } as const;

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
  ref,
  iconMotion,
  trailingIcon,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  variant?: Variant;
  size?: keyof typeof sizeCls;
  /** Shown before the label; a spinner replaces it while loading. */
  icon?: ReactNode;
  loading?: boolean;
  loadingLabel?: ReactNode;
  /** For a dialog's initialFocus. */
  ref?: Ref<HTMLButtonElement>;
  /** How the icon moves on hover (src/index.css, "Icon motion on buttons"): forward, external, download, add... */
  iconMotion?: IconMotion;
  /** An icon after the label (an arrow for forward or external). */
  trailingIcon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      ref={ref}
      data-icon-motion={iconMotion}
      type={type}
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(base, variantCls[variant], variant !== "link" && sizeCls[size], className)}
    >
      {loading ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : icon ? <span className="motion-icon inline-flex">{icon}</span> : null}
      {loading ? (loadingLabel ?? children) : children}
      {trailingIcon && !loading ? <span className="motion-icon inline-flex">{trailingIcon}</span> : null}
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
