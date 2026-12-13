"use client";

// What the charts share: the "Live" mark of a chart that redraws by itself (SpeedCard, DarkPanel).

/** A pulsing dot and "Live": the chart redraws by itself when the data changes. */
export function LiveDot() {
  return (
    <span className="inline-flex items-center gap-2" title="Updates by itself as new data arrives">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
      </span>
      <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Live</span>
    </span>
  );
}
