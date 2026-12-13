"use client";

import type { ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { LiveDot } from "./ChartKit";

// The Dashboard's dark panel ("How fast you apply", SpeedCard), for the charts of other pages (the owner,
// 2026-12-11: Applications submitted per day and Jobs Added per Sync in the Dashboard's look): the ink card with its
// faint dot grid and warm glow, one big number, a few small figures, a smooth white line over a soft fill, and a
// row of figures under a hairline.

const eyebrow = "text-[10px] font-medium uppercase tracking-[0.14em]";
const TICK = { fontSize: 11, fill: "rgba(255,255,255,0.45)" };

/** Colours of the job boards on the ink panel (the light-page colours of greenhouse and workday do not show on it). */
export const DARK_BOARD: Record<string, string> = {
  greenhouse: "#ffffff", ashby: "#5683d2", workday: "#f0fa9e", oracle: "#f59e0b", lever: "#b4c7e7", rippling: "#a8a29e",
};

export function DarkPanel({ label, value, unit, stats, footer, children, live = true }: {
  label: string;
  value: ReactNode;
  /** Shown after the number, smaller ("applications"). */
  unit?: ReactNode;
  /** Small figures beside the number: [label, value]. */
  stats?: [string, ReactNode][];
  /** Under a hairline, below the chart. */
  footer?: ReactNode;
  children: ReactNode;
  live?: boolean;
}) {
  return (
    <div className="font-ramp relative overflow-hidden rounded-3xl bg-[#1a1919] p-7 text-white sm:p-10">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.14)_1px,transparent_1px)] [background-size:12px_12px] [mask-image:linear-gradient(110deg,transparent_25%,#000_90%)]" />
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-amber-500/25 blur-3xl" />
      <div className="relative">
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
          <div>
            <div className="flex items-center gap-3">
              <p className={`${eyebrow} text-white/50`}>{label}</p>
              {live && <LiveDot />}
            </div>
            <p className="mt-3 text-6xl font-medium tracking-[-0.04em] tabular-nums sm:text-7xl">
              {value}
              {unit && <span className="ml-2 text-2xl font-normal tracking-normal text-white/50">{unit}</span>}
            </p>
          </div>
          {stats && stats.length > 0 && (
            <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
              {stats.map(([k, v]) => (
                <div key={k}><dt className="text-white/45">{k}</dt><dd className="mt-0.5 font-medium tabular-nums">{v}</dd></div>
              ))}
            </dl>
          )}
        </div>
        <div className="mt-8">{children}</div>
        {footer && <div className="mt-8 border-t border-white/10 pt-7">{footer}</div>}
      </div>
    </div>
  );
}

/** A row of figures under the chart: a coloured dot, a name, a number, and a thin bar of its share. */
export function DarkFigures({ items }: { items: { name: string; value: number; color: string }[] }) {
  const sum = items.reduce((n, i) => n + i.value, 0) || 1;
  return (
    <ul className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((i) => (
        <li key={i.name}>
          <p className="flex items-center gap-2 text-sm text-white/70"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: i.color }} aria-hidden />{i.name}</p>
          <p className="mt-1.5 text-2xl font-medium tracking-[-0.02em] tabular-nums">{i.value.toLocaleString()}</p>
          <div className="mt-2.5 h-1 rounded-full bg-white/10">
            <div className="h-1 rounded-full" style={{ width: `${Math.max(2, (i.value / sum) * 100)}%`, backgroundColor: i.color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export type DarkPoint = {
  label: string;
  value: number;
  rows?: { name: string; value: number; color: string }[];
  /** A dot on the line at this point, in its own colour, and what it stands for ("Week starts"). */
  mark?: { color: string; label: string };
};

/** What the coloured dots on a line stand for, in a row above the chart. */
export function DarkLegend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <ul className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-white/60">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-2">
          <span aria-hidden className="size-2 rounded-full ring-2 ring-[#1a1919]" style={{ backgroundColor: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

interface TipProps { active?: boolean; payload?: ReadonlyArray<{ payload?: DarkPoint }>; unit: string }

/** The light tooltip on the ink panel: the label, the number, and its parts when it has them. */
function Tip({ active, payload, unit }: TipProps) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  const rows = (p.rows || []).filter((r) => r.value > 0);
  return (
    <div className="font-ramp min-w-40 rounded-xl bg-white px-3.5 py-2.5 text-[#1a1919] shadow-xl">
      <p className="flex items-center gap-1.5 text-[11px] text-[rgba(26,25,25,0.5)]">
        {p.label}
        {p.mark && <><span aria-hidden className="size-1.5 rounded-full ring-1 ring-black/10" style={{ backgroundColor: p.mark.color }} />{p.mark.label}</>}
      </p>
      <p className="mt-0.5 text-lg font-medium tabular-nums">{p.value.toLocaleString()} <span className="text-xs font-normal text-[rgba(26,25,25,0.5)]">{unit}</span></p>
      {rows.length > 1 && (
        <ul className="mt-1.5 space-y-0.5 border-t border-[rgba(26,25,25,0.08)] pt-1.5">
          {rows.map((r) => (
            <li key={r.name} className="flex items-center justify-between gap-4 text-xs">
              <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full ring-1 ring-black/10" style={{ backgroundColor: r.color }} />{r.name}</span>
              <span className="tabular-nums">{r.value.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The smooth white line with a soft fill, its last point marked as on the Dashboard, and a coloured dot on every
 *  point that carries a mark (the first and last day of each week on Applications submitted). */
export function DarkArea({ data, unit, id, height = 240 }: { data: DarkPoint[]; unit: string; id: string; height?: number }) {
  const last = data.length - 1;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity={0.28} />
            <stop offset="1" stopColor="#ffffff" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 6" />
        <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} minTickGap={36} dy={8} />
        <YAxis tick={TICK} axisLine={false} tickLine={false} allowDecimals={false} width={44} />
        <Tooltip cursor={{ stroke: "rgba(255,255,255,0.3)", strokeWidth: 1 }} content={<Tip unit={unit} />} />
        <Area
          type="monotone"
          dataKey="value"
          stroke="#ffffff"
          strokeWidth={2}
          strokeLinecap="round"
          fill={`url(#${id})`}
          activeDot={{ r: 5, fill: "#ffffff", stroke: "#1a1919", strokeWidth: 3 }}
          dot={(p: { index?: number; cx?: number; cy?: number; payload?: DarkPoint }) => {
            if (p.cx == null || p.cy == null) return <g key={`d${p.index}`} />;
            const mark = p.payload?.mark;
            // The last point keeps its halo; a marked one takes its mark's colour, ringed in the panel's ink so it
            // reads as a dot sitting on the line.
            if (p.index === last) return <circle key="last" cx={p.cx} cy={p.cy} r={4.5} fill={mark?.color || "#ffffff"} stroke="rgba(255,255,255,0.25)" strokeWidth={6} />;
            if (mark) return <circle key={`d${p.index}`} cx={p.cx} cy={p.cy} r={4} fill={mark.color} stroke="#1a1919" strokeWidth={2} />;
            return <g key={`d${p.index}`} />;
          }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
