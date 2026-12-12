"use client";

// The History page's two charts, in their own file so the chart library loads after the page's numbers and list.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ChartTooltipProps, SyncChartPoint } from "../../types/admin";
import { DarkArea, DarkPanel } from "../../components/charts/DarkPanel";

function CustomTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg bg-gray-900 px-3 py-2 shadow-lg">
      <p className="text-[10px] font-bold text-gray-400 mb-1">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="text-xs font-semibold text-white">
          {p.name}: <span style={{ color: p.color }}>{p.value}</span>
        </p>
      ))}
    </div>
  );
}

const AXIS = { fontSize: 10, fill: "#9ca3af" };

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

const SHADES = ["#1a1919", "#3f3f46", "#71717a", "#a1a1aa", "#d4d4d8", "#e4e4e7"];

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
