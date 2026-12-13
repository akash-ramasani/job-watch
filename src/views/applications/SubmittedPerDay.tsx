"use client";

import { useEffect, useMemo, useState } from "react";
import { DARK_BOARD, DarkArea, DarkBandKey, DarkFigures, DarkPanel, type DarkBand, type DarkPoint } from "../../components/charts/DarkPanel";
import { BOARD_NAME, DAILY_FROM, type DayCount } from "./shared";

// ── Submitted per day ────────────────────────────────────────────────────────
// In the Dashboard's dark panel (the owner, 2026-12-11): the total, today, the last 7 days and the best day; a point
// per day from the first day counted to today (days with nothing are zero, so the line is true), each day's boards in
// its tooltip; a soft light shade on the line from each Monday to Friday; and each board's total under the chart.
const BOARD_ORDER = ["greenhouse", "ashby", "workday", "oracle", "lever", "rippling"];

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

  // A point per day, and each working week as one stretch of them: Monday to Friday (the owner, 2026-12-12), shown
  // as one soft light shade on the line itself. A week the chart starts or ends inside is shaded as far as it goes.
  const { points, weeks } = useMemo<{ points: DarkPoint[]; weeks: DarkBand[] }>(() => {
    if (daily.length === 0) return { points: [], weeks: [] };
    const byKey = new Map(daily.map((d) => [d.key, d]));
    const first = new Date(`${daily[daily.length - 1].key}T12:00:00`).getTime();
    const out: DarkPoint[] = [], bands: DarkBand[] = [];
    let open: number | null = null;
    for (let t = first; dayKey(t) <= todayKey; t += 86400000) {
      const d = byKey.get(dayKey(t));
      const weekday = new Date(t).getDay(), working = weekday >= 1 && weekday <= 5;
      if (working && open === null) open = out.length;
      if (!working && open !== null) { bands.push({ from: open, to: out.length - 1 }); open = null; }
      out.push({
        label: new Date(t).toLocaleDateString([], { month: "short", day: "numeric" }),
        value: d?.total ?? 0,
        rows: boards.map((b) => ({ name: BOARD_NAME[b] || b, value: d?.boards[b] ?? 0, color: color(b) })),
      });
    }
    if (open !== null) bands.push({ from: open, to: out.length - 1 });
    return { points: out, weeks: bands };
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
          <DarkBandKey label="Monday to Friday" />
          <DarkArea data={points} unit="submitted" id="submitted-per-day" bands={weeks} />
        </>
      )}
    </DarkPanel>
  );
}
