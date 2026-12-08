import type { ReactNode } from "react";
import { cn, radius } from "./tokens";

// A small status label ("Current", "Revoked", "Linked"). About 20px tall, so its corners are 6px: the text field's
// 12px corners at 38px, scaled to its height (see radius in tokens.ts). A pill this small reads as a different shape.
const TONES = {
  positive: "bg-emerald-50 text-emerald-700",
  negative: "bg-red-50 text-red-700",
  neutral: "bg-gray-900/[0.05] text-gray-700",
  dark: "bg-neutral-900 text-white",
} as const;

export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof TONES; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex shrink-0 items-center px-2 py-0.5 text-xs font-medium", radius.badge, TONES[tone], className)}>{children}</span>;
}
