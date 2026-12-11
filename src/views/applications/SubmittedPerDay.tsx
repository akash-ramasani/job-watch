"use client";

import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CHART, ChartCard, ChartTooltip, Legend } from "../../components/charts/ChartKit";
import { BOARD_NAME, DAILY_FROM, type DayCount } from "./shared";

// ── Submitted per day ────────────────────────────────────────────────────────
// A smooth stacked area, one layer per job board, a point per day from the
// first day counted to today (days with nothing are zero, so the line is true).
const BOARD_ORDER = ["greenhouse", "ashby", "workday", "lever", "rippling"];

export default function SubmittedPerDay({ daily }: { daily: DayCount[] }) {
  // Follows the clock, so "today" moves on at midnight without a reload.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const dayKey = (ms: number) => new Date(ms).toLocaleDateString("en-CA");
  const todayKey = dayKey(now);
  const weekAgo = dayKey(now - 6 * 86400000);
  const total = daily.reduce((n, d) => n + d.total, 0);
  const today = daily.find((d) => d.key === todayKey)?.total ?? 0;
  const week = daily.filter((d) => d.key >= weekAgo).reduce((n, d) => n + d.total, 0);
  const boards = [...BOARD_ORDER, ...new Set(daily.flatMap((d) => Object.keys(d.boards)).filter((b) => !BOARD_ORDER.includes(b)))].filter((b) => daily.some((d) => d.boards[b]));
  const since = new Date(DAILY_FROM).toLocaleDateString([], { month: "short", day: "numeric" });

  const points = useMemo(() => {
    if (daily.length === 0) return [];
    const byKey = new Map(daily.map((d) => [d.key, d]));
    const first = new Date(`${daily[daily.length - 1].key}T12:00:00`).getTime();
    const out: Record<string, string | number>[] = [];
    for (let t = first; dayKey(t) <= todayKey; t += 86400000) {
      const k = dayKey(t);
      out.push({ label: new Date(t).toLocaleDateString([], { month: "short", day: "numeric" }), ...Object.fromEntries(boards.map((b) => [b, byKey.get(k)?.boards[b] ?? 0])) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- boards is derived from daily
  }, [daily, todayKey]);

  return (
    <ChartCard
      label="Applications submitted per day"
      value={total.toLocaleString()}
      hint={`submitted since ${since}`}
      aside={
        <>
          <dl className="flex gap-6 text-right">
            {[["Today", today], ["Last 7 days", week]].map(([label, n]) => (
              <div key={label}>
                <dt className="text-[10px] font-bold uppercase tracking-widest text-gray-400">{label}</dt>
                <dd className="text-sm font-bold tabular-nums text-gray-900">{Number(n).toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <Legend items={boards.map((b) => ({ name: BOARD_NAME[b] || b, color: CHART.boards[b] || CHART.other }))} />
        </>
      }
    >
      {points.length < 2 ? (
        <p className="text-sm text-gray-500">{daily.length === 0 ? `Nothing submitted since ${since} yet.` : "The chart starts after a second day of applications."}</p>
      ) : (
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={points} margin={{ top: 5, right: 5, left: -20, bottom: 5 }}>
            <defs>
              {boards.map((b) => (
                <linearGradient key={b} id={`sub-${b}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={CHART.boards[b] || CHART.other} stopOpacity={0.45} />
                  <stop offset="95%" stopColor={CHART.boards[b] || CHART.other} stopOpacity={0.08} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} />
            <XAxis dataKey="label" tick={CHART.tick} axisLine={false} tickLine={false} minTickGap={24} />
            <YAxis tick={CHART.tick} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip content={<ChartTooltip total />} />
            {boards.map((b) => (
              <Area key={b} type="monotone" stackId="boards" dataKey={b} name={BOARD_NAME[b] || b} stroke={CHART.boards[b] || CHART.other} strokeWidth={2} fill={`url(#sub-${b})`} />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      )}
    </ChartCard>
  );
}

