"use client";

import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import type { IconMotion } from "./ActionButton";
import { cn } from "./tokens";

// A round button that is only an icon: close, filter, copy, refresh, more. Its name is required, because the icon
// alone says nothing to a screen reader; it is also the hover title unless one is given. Hover and press answer in
// 120ms, ease-out (the site's motion rules, src/index.css).

const base =
  "inline-flex shrink-0 items-center justify-center rounded-full transition-[color,background-color,border-color] duration-120 ease-out focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-gray-900/30 disabled:pointer-events-none disabled:opacity-30";

const sizeCls = {
  /** 32px, a 16px icon: inside rows and cards (a list's arrows and Remove). */
  sm: "size-8 [&_svg]:size-4",
  /** 36px, a 16px icon: beside a field or a heading. */
  md: "size-9 [&_svg]:size-4",
  /** 40px, a 20px icon: level with 40px buttons and fields. */
  lg: "size-10 [&_svg]:size-5",
} as const;

const variantCls = {
  ghost: "text-gray-500 hover:bg-gray-900/5 hover:text-gray-900",
  outline: "border border-gray-900/15 text-gray-900 hover:bg-gray-900/5",
  solid: "bg-gray-900 text-page hover:bg-gray-900/90",
} as const;

export function IconButton({
  label,
  icon,
  size = "md",
  variant = "ghost",
  active = false,
  className,
  title,
  type = "button",
  ref,
  motion,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  /** What the button does ("Close", "Show filters"). */
  label: string;
  icon: ReactNode;
  size?: keyof typeof sizeCls;
  variant?: keyof typeof variantCls;
  /** Pressed or open (a filter panel that is showing): drawn in ink. */
  active?: boolean;
  ref?: Ref<HTMLButtonElement>;
  /** How the icon moves on hover (src/index.css, "Icon motion on buttons"). */
  motion?: IconMotion;
}) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      data-icon-motion={motion}
      title={title ?? label}
      className={cn(base, sizeCls[size], active ? "border border-gray-900 bg-gray-900 text-page hover:bg-gray-900/90" : variantCls[variant], className)}
      {...props}
    >
      <span className="motion-icon inline-flex">{icon}</span>
    </button>
  );
}
