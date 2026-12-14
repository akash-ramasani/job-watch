import type { ReactNode } from "react";
import { cn } from "../kit/tokens";

// The ink card every chart sits on (the Dashboard's "How fast you apply", Applications submitted per day, History's
// jobs per sync): Ramp's black, a faint dot grid fading out to the left, a warm glow in the top right corner, and the
// same padding everywhere, so a chart's first line starts at the same point on every page. Kept apart from
// DarkPanel.tsx so the Dashboard's card does not bring the chart library with it.
export function DarkCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("font-ramp relative overflow-hidden rounded-3xl bg-[#1a1919] p-7 text-white sm:p-10", className)}>
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.14)_1px,transparent_1px)] [background-size:12px_12px] [mask-image:linear-gradient(110deg,transparent_25%,#000_90%)]" />
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-amber-500/25 blur-3xl" />
      <div className="relative">{children}</div>
    </div>
  );
}
