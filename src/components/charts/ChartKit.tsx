"use client";

import type { ReactNode } from "react";

// The shared look of the charts, after "Jobs Added per Sync" on the History
// page: a white card, a small capitals label, one big number, and a smooth
// area chart in indigo on a faint dashed grid.

export const CHART = {
  indigo: "#0c1b48",
  grid: "#eaf3fc",
  tick: { fontSize: 10, fill: "#9ca3af" },
  // Job boards and steps keep one colour each, everywhere.
  boards: { greenhouse: "#0c1b48", ashby: "#62a7ea", workday: "#3f7fc4", lever: "#c9bf0a", rippling: "#9fc7f1" } as Record<string, string>,
  other: "#9ca3af",
};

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

export function ChartCard({
  label,
  value,
  hint,
  aside,
  live = true,
  children,
  className = "",
}: {
  label: string;
  value?: ReactNode;
  hint?: ReactNode;
  /** Shown at the top right, under the Live dot: small stats or a legend. */
  aside?: ReactNode;
  live?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-200 ${className}`}>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-[10px] font-black uppercase tracking-widest text-gray-400">{label}</h3>
          {value !== undefined && <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{value}</p>}
          {hint && <p className="text-xs text-gray-400">{hint}</p>}
        </div>
        <div className="flex flex-col items-end gap-3">
          {live && <LiveDot />}
          {aside}
        </div>
      </div>
      {children}
    </div>
  );
}

/** A legend: a dot, a name and an optional value per series. */
export function Legend({ items }: { items: { name: string; color: string; value?: ReactNode }[] }) {
  return (
    <ul className="flex flex-wrap justify-end gap-x-4 gap-y-1 text-xs text-gray-600">
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ backgroundColor: i.color }} aria-hidden />
          {i.name}
          {i.value !== undefined && <span className="font-semibold tabular-nums text-gray-900">{i.value}</span>}
        </li>
      ))}
    </ul>
  );
}

interface TooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: ReadonlyArray<{ name?: string | number; value?: unknown; color?: string }>;
  /** Formats a value ("7.4 min"). */
  format?: (v: number) => string;
  /** Adds a total row under the series. */
  total?: boolean;
}

/** The dark tooltip: the label, then one row per series that has a value. */
export function ChartTooltip({ active, payload, label, format = (v) => v.toLocaleString(), total = false }: TooltipProps) {
  const rows = (payload || []).filter((p) => typeof p.value === "number" && (p.value as number) > 0);
  if (!active || rows.length === 0) return null;
  const sum = rows.reduce((n, p) => n + (p.value as number), 0);
  return (
    <div className="rounded-lg bg-gray-900 px-3 py-2 shadow-lg">
      <p className="mb-1 text-[10px] font-bold text-gray-400">{label}</p>
      {rows.map((p) => (
        <p key={String(p.name)} className="flex items-center justify-between gap-4 text-xs font-semibold text-white">
          <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full" style={{ backgroundColor: p.color }} />{p.name}</span>
          <span className="tabular-nums">{format(p.value as number)}</span>
        </p>
      ))}
      {total && rows.length > 1 && (
        <p className="mt-1 flex justify-between gap-4 border-t border-white/15 pt-1 text-xs font-bold text-white">
          <span>Total</span><span className="tabular-nums">{format(sum)}</span>
        </p>
      )}
    </div>
  );
}
