import type { ReactNode } from "react";
import { cn, radius } from "./tokens";

// A small status label ("Current", "Revoked", "Linked"), as v0-optimus-delta.vercel.app's tags: square, JetBrains Mono
// 12px, a hairline border ("SOC 2") or solid ink ("Save 17%").
const TONES = {
  positive: "border border-emerald-600/25 text-emerald-700",
  negative: "border border-red-600/25 text-red-700",
  neutral: "border border-gray-900/10 text-gray-900",
  dark: "bg-gray-900 text-page",
} as const;

export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof TONES; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex shrink-0 items-center px-2 py-0.5 font-mono text-xs", radius.badge, TONES[tone], className)}>{children}</span>;
}
