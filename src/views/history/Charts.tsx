"use client";

// The History page's two charts, in their own file so the chart library loads after the page's numbers and list.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ChartTooltipProps, SyncChartPoint } from "../../types/admin";
import { DarkArea, DarkPanel } from "../../components/charts/DarkPanel";

// The ink tooltip on the light card. Each reason's shade is a dot beside its name, not the colour of its number: the
// darkest shade is the tooltip's own ink and did not show.
function CustomTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg bg-gray-900 px-3 py-2 shadow-lg">
      <p className="mb-1 text-[11px] text-white/50">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-1.5 text-xs text-white">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full ring-1 ring-white/30" style={{ backgroundColor: p.color }} />
          {p.name}: <span className="font-medium tabular-nums">{p.value}</span>
        </p>
      ))}
    </div>
  );
}

// The warm greys of the site's palette (src/index.css: gray-400 for the ticks).
const AXIS = { fontSize: 10, fill: "#a8a4a1" };

/**
 * Jobs written by each sync run, in the Dashboard's dark panel (the owner, 2026-12-11): the total, the runs, the
 * typical and the largest run, and a point per run.
 */
export function JobsPerSyncChart({ data }: { data: SyncChartPoint[] }) {
  const total = data.reduce((n, d) => n + d.written, 0);
  const sorted = data.map((d) => d.written).sort((a, b) => a - b);
  const median = sorted.length ? sorted[sorted.length >> 1] : 0;
  return (
    <DarkPanel
      label="Jobs added per sync"
      value={total.toLocaleString()}
      unit="jobs added"
      stats={[["Syncs", data.length.toLocaleString()], ["Typical sync", median.toLocaleString()], ["Largest sync", (sorted[sorted.length - 1] ?? 0).toLocaleString()]]}
    >
      <DarkArea data={data.map((d) => ({ label: d.label, value: d.written }))} unit="jobs added" id="jobs-per-sync" />
    </DarkPanel>
  );
}

// Ink to the light warm grey, one per reason (gray-900, 700, 500, 400, 300, 200 in src/index.css).
const SHADES = ["#1a1919", "#3f3c3a", "#6e6a68", "#a8a4a1", "#d2cecb", "#e9e5e2"];

/** Jobs kept out of the feed per day, stacked by reason. `series`: [data key, its name], in order. */
export function DropsChart({ data, series }: { data: Record<string, string | number>[]; series: [string, string][] }) {
  return (
    <ResponsiveContainer width="100%" height={160}>
      <BarChart data={data} margin={{ top: 16, right: 5, left: -20, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f4f2f0" />
        <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} allowDecimals={false} />
        <Tooltip content={<CustomTooltip />} />
        {series.map(([k, name], i) => <Bar key={k} dataKey={k} stackId="d" name={name} fill={SHADES[i % SHADES.length]} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}
