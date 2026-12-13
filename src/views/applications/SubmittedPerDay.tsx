"use client";

import { useEffect, useMemo, useState } from "react";
import { DARK_BOARD, DarkArea, DarkFigures, DarkLegend, DarkPanel, type DarkPoint } from "../../components/charts/DarkPanel";
import { BOARD_NAME, DAILY_FROM, type DayCount } from "./shared";

// ── Submitted per day ────────────────────────────────────────────────────────
// In the Dashboard's dark panel (the owner, 2026-12-11): the total, today, the last 7 days and the best day; a point
// per day from the first day counted to today (days with nothing are zero, so the line is true), each day's boards in
// its tooltip; a coloured dot on the first and last day of each week; and each board's total under the chart.
const BOARD_ORDER = ["greenhouse", "ashby", "workday", "oracle", "lever", "rippling"];

// A dot on the line where each week starts and where it ends (the owner, 2026-12-12), in two colours: Monday and
// Sunday, the week JobWatch counts by everywhere (scripts/lib/week.mjs, the date picker). Green as the site's
// "live" dot, and a rose that no job board uses on this panel.
const WEEK_START = { color: "#34d399", label: "Week starts" };
const WEEK_END = { color: "#fb7185", label: "Week ends" };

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
  const best = daily.reduce((m, d) => Math.max(m, d.total), 0);
  const boards = [...BOARD_ORDER, ...new Set(daily.flatMap((d) => Object.keys(d.boards)).filter((b) => !BOARD_ORDER.includes(b)))].filter((b) => daily.some((d) => d.boards[b]));
  const since = new Date(DAILY_FROM).toLocaleDateString([], { month: "short", day: "numeric" });
  const color = (b: string) => DARK_BOARD[b] || "#a1a1aa";

  const points = useMemo<DarkPoint[]>(() => {
    if (daily.length === 0) return [];
    const byKey = new Map(daily.map((d) => [d.key, d]));
    const first = new Date(`${daily[daily.length - 1].key}T12:00:00`).getTime();
    const out: DarkPoint[] = [];
    for (let t = first; dayKey(t) <= todayKey; t += 86400000) {
      const d = byKey.get(dayKey(t));
      const weekday = new Date(t).getDay();
      out.push({
        label: new Date(t).toLocaleDateString([], { month: "short", day: "numeric" }),
        value: d?.total ?? 0,
        mark: weekday === 1 ? WEEK_START : weekday === 0 ? WEEK_END : undefined,
        rows: boards.map((b) => ({ name: BOARD_NAME[b] || b, value: d?.boards[b] ?? 0, color: color(b) })),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- boards is derived from daily
  }, [daily, todayKey]);

  return (
    <DarkPanel
      label="Applications submitted"
      value={total.toLocaleString()}
      unit={`since ${since}`}
      stats={[["Today", today.toLocaleString()], ["Last 7 days", week.toLocaleString()], ["Best day", best.toLocaleString()]]}
      footer={boards.length > 0 && <DarkFigures items={boards.map((b) => ({ name: BOARD_NAME[b] || b, value: daily.reduce((n, d) => n + (d.boards[b] || 0), 0), color: color(b) }))} />}
    >
      {points.length < 2 ? (
        <p className="py-16 text-center text-sm text-white/50">{daily.length === 0 ? `Nothing submitted since ${since} yet.` : "The chart starts after a second day of applications."}</p>
      ) : (
        <>
          <DarkLegend items={[{ ...WEEK_START, label: "Week starts (Monday)" }, { ...WEEK_END, label: "Week ends (Sunday)" }]} />
          <DarkArea data={points} unit="submitted" id="submitted-per-day" />
        </>
      )}
    </DarkPanel>
  );
}
