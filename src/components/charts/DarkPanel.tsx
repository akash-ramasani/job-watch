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

export type DarkPoint = { label: string; value: number; rows?: { name: string; value: number; color: string }[] };

/** A stretch of the line in the second colour: the first and last point it covers (their places in the data). */
export type DarkBand = { from: number; to: number };
// The line itself changes colour over a stretch (the owner, 2026-12-12: no bar down the chart and no thicker line,
// "just a different shade from Monday to Friday"): the same 2px line, in a light amber (the panel's warm glow)
// where the rest of it is white.
const STRETCH = "#fcd34d";

/** What the second colour of the line stands for, in a row above the chart ("Monday to Friday"). */
export function DarkBandKey({ label }: { label: string }) {
  return (
    <p className="mb-4 flex items-center gap-2.5 text-xs text-white/60">
      <span aria-hidden className="block h-0.5 w-6 rounded-full" style={{ backgroundColor: STRETCH }} />
      {label}
    </p>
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
      <p className="text-[11px] text-[rgba(26,25,25,0.5)]">{p.label}</p>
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

/** The smooth white line with a soft fill, its last point marked as on the Dashboard. `bands` are the stretches of
 *  the line drawn in its second colour, from one point to another (each Monday to Friday on Applications submitted). */
export function DarkArea({ data, unit, id, height = 240, bands = [] }: { data: DarkPoint[]; unit: string; id: string; height?: number; bands?: DarkBand[] }) {
  const last = data.length - 1;
  // The points by their place in the data: a label ("Dec 7") comes round again after a year, and a stretch runs
  // from one place to another.
  const rows = data.map((d, i) => ({ ...d, i }));
  const stretches = last > 0 ? bands.filter((b) => b.to > b.from && b.from >= 0 && b.to <= last) : [];
  // The last point's mark and the hovered point's, on whichever line is drawn last, so no line runs over them.
  const dots = {
    activeDot: { r: 5, fill: "#ffffff", stroke: "#1a1919", strokeWidth: 3 },
    dot: (p: { index?: number; cx?: number; cy?: number }) =>
      p.index === last && p.cx != null && p.cy != null
        ? <circle key="last" cx={p.cx} cy={p.cy} r={4.5} fill="#ffffff" stroke="rgba(255,255,255,0.25)" strokeWidth={6} />
        : <g key={`d${p.index}`} />,
  };
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={rows} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity={0.28} />
            <stop offset="1" stopColor="#ffffff" stopOpacity={0} />
          </linearGradient>
          {/* The second colour along the line, left to right: there on each stretch, nothing between them. The points
              are evenly spaced, so a point's place in the data is its place along the line. */}
          {stretches.length > 0 && (
            <linearGradient id={`${id}-stretch`} x1="0" y1="0" x2="1" y2="0">
              {stretches.flatMap((b) => {
                const from = b.from / last, to = b.to / last;
                return [
                  <stop key={`${b.from}a`} offset={from} stopColor={STRETCH} stopOpacity={0} />,
                  <stop key={`${b.from}b`} offset={from} stopColor={STRETCH} stopOpacity={1} />,
                  <stop key={`${b.from}c`} offset={to} stopColor={STRETCH} stopOpacity={1} />,
                  <stop key={`${b.from}d`} offset={to} stopColor={STRETCH} stopOpacity={0} />,
                ];
              })}
            </linearGradient>
          )}
        </defs>
        <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 6" />
        <XAxis dataKey="i" tickFormatter={(i: number) => rows[i]?.label ?? ""} tick={TICK} axisLine={false} tickLine={false} minTickGap={36} dy={8} />
        <YAxis tick={TICK} axisLine={false} tickLine={false} allowDecimals={false} width={44} />
        <Tooltip cursor={{ stroke: "rgba(255,255,255,0.3)", strokeWidth: 1 }} content={<Tip unit={unit} />} />
        <Area
          type="monotone"
          dataKey="value"
          stroke="#ffffff"
          strokeWidth={2}
          strokeLinecap="round"
          fill={`url(#${id})`}
          {...(stretches.length > 0 ? { dot: false, activeDot: false } : dots)}
        />
        {/* The same line again, the same width, over the white one: it shows only where its colour is (the gradient
            above), so the line is one line that changes colour. The white line stays whole under it. */}
        {stretches.length > 0 && (
          <Area
            type="monotone"
            dataKey="value"
            stroke={`url(#${id}-stretch)`}
            strokeWidth={2}
            strokeLinecap="butt"
            fill="none"
            tooltipType="none"
            legendType="none"
            {...dots}
          />
        )}
      </AreaChart>
    </ResponsiveContainer>
  );
}
