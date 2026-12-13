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

/** A stretch of the line that is shaded: the first and last point it covers (their places in the data). */
export type DarkBand = { from: number; to: number };
// The shade is on the line itself (the owner, 2026-12-12: not a bar down the chart): a wide, soft white stroke
// under the line, following its curve, like a highlighter. Light on the ink panel, never a darker patch.
const SHADE = "#ffffff";
const SHADE_OPACITY = 0.22;
const SHADE_WIDTH = 14;
// The shade tails off just past each end (this much of the gap between two points), so it ends softly and not in a
// straight cut across a steep part of the line.
const SHADE_TAIL = 0.4;

/** What the shade on the line stands for, in a row above the chart ("Monday to Friday"): a piece of shaded line. */
export function DarkBandKey({ label }: { label: string }) {
  return (
    <p className="mb-4 flex items-center gap-2.5 text-xs text-white/60">
      <span aria-hidden className="relative block h-3 w-7">
        <span className="absolute inset-0 rounded-[3px]" style={{ backgroundColor: SHADE, opacity: SHADE_OPACITY }} />
        <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-white" />
      </span>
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

/** The smooth white line with a soft fill, its last point marked as on the Dashboard. `bands` shades stretches of
 *  the line itself, from one point to another (each Monday to Friday on Applications submitted). */
export function DarkArea({ data, unit, id, height = 240, bands = [] }: { data: DarkPoint[]; unit: string; id: string; height?: number; bands?: DarkBand[] }) {
  const last = data.length - 1;
  // The points by their place in the data: a label ("Dec 7") comes round again after a year, and a shade is drawn
  // from one place to another.
  const rows = data.map((d, i) => ({ ...d, i }));
  const shaded = last > 0 ? bands.filter((b) => b.to > b.from && b.from >= 0 && b.to <= last) : [];
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={rows} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity={0.28} />
            <stop offset="1" stopColor="#ffffff" stopOpacity={0} />
          </linearGradient>
          {/* The shade's colour along the line, left to right: there on each stretch, fading to nothing just past its
              ends. The points are evenly spaced, so a point's place in the data is its place along the line. */}
          {shaded.length > 0 && (
            <linearGradient id={`${id}-shade`} x1="0" y1="0" x2="1" y2="0">
              {shaded.flatMap((b) => {
                const at = (i: number) => Math.min(1, Math.max(0, i / last));
                return [
                  <stop key={`${b.from}a`} offset={at(b.from - SHADE_TAIL)} stopColor={SHADE} stopOpacity={0} />,
                  <stop key={`${b.from}b`} offset={at(b.from)} stopColor={SHADE} stopOpacity={SHADE_OPACITY} />,
                  <stop key={`${b.from}c`} offset={at(b.to)} stopColor={SHADE} stopOpacity={SHADE_OPACITY} />,
                  <stop key={`${b.from}d`} offset={at(b.to + SHADE_TAIL)} stopColor={SHADE} stopOpacity={0} />,
                ];
              })}
            </linearGradient>
          )}
        </defs>
        <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 6" />
        <XAxis dataKey="i" tickFormatter={(i: number) => rows[i]?.label ?? ""} tick={TICK} axisLine={false} tickLine={false} minTickGap={36} dy={8} />
        <YAxis tick={TICK} axisLine={false} tickLine={false} allowDecimals={false} width={44} />
        <Tooltip cursor={{ stroke: "rgba(255,255,255,0.3)", strokeWidth: 1 }} content={<Tip unit={unit} />} />
        {/* The same line again, wide and soft, drawn first so the line itself runs over it: it shows only where
            its colour is (the gradient above), so it is exactly the line's own curve on those stretches. */}
        {shaded.length > 0 && (
          <Area
            type="monotone"
            dataKey="value"
            stroke={`url(#${id}-shade)`}
            strokeWidth={SHADE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            dot={false}
            activeDot={false}
            tooltipType="none"
            legendType="none"
          />
        )}
        <Area
          type="monotone"
          dataKey="value"
          stroke="#ffffff"
          strokeWidth={2}
          strokeLinecap="round"
          fill={`url(#${id})`}
          activeDot={{ r: 5, fill: "#ffffff", stroke: "#1a1919", strokeWidth: 3 }}
          dot={(p: { index?: number; cx?: number; cy?: number }) =>
            p.index === last && p.cx != null && p.cy != null
              ? <circle key="last" cx={p.cx} cy={p.cy} r={4.5} fill="#ffffff" stroke="rgba(255,255,255,0.25)" strokeWidth={6} />
              : <g key={`d${p.index}`} />}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
