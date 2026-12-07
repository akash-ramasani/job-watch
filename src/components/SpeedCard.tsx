"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import type { FirestoreDate } from "../types";
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CHART, ChartCard, ChartTooltip, Legend } from "./charts/ChartKit";

// The stage clock (functions/lib/stageClock.cjs): minutes from a job being
// published to the application being submitted, by stage, per board.
// Reads users/{uid}/syncState/stageClock.

type BoardId = "all" | "greenhouse" | "ashby" | "workday" | "lever" | "rippling";
type StageId = "seen" | "scored" | "started" | "submitted";

/** Minutes spent in one stage: median and 90th percentile. */
interface StageStat {
  p50: number;
  p90: number;
}

/** One board's timings: a stat per stage, the total, and counts. */
interface BoardStats extends Partial<Record<StageId | "total", StageStat>> {
  /** Applications counted. */
  n?: number;
  /** Applications over 24 hours, left out of the timings. */
  late?: number;
}

type BoardTimings = Partial<Record<BoardId, BoardStats>>;

/** `users/{uid}/syncState/stageClock`. */
export interface StageClockData {
  last7?: BoardTimings;
  /** Keyed by Pacific day ("2026-12-05"). */
  days?: Record<string, BoardTimings>;
  updatedAt?: FirestoreDate;
}

const BOARDS: [BoardId, string][] = [
  ["all", "All boards"],
  ["greenhouse", "Greenhouse"],
  ["ashby", "Ashby"],
  ["workday", "Workday"],
  ["lever", "Lever"],
  ["rippling", "Rippling"],
];
const DAY_MS = 86400000;
const pacificDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });

/** The last 7 Pacific day keys, oldest first. */
function lastSevenDays(nowMs: number): string[] {
  const keys: string[] = [];
  for (let i = 0; keys.length < 7 && i < 10; i++) {
    const k = pacificDay.format(new Date(nowMs - i * DAY_MS));
    if (!keys.includes(k)) keys.push(k);
  }
  return keys.reverse();
}

const known = (s: StageStat | null | undefined): s is StageStat => !!s && Number.isFinite(s.p50);
const shortDay = (key: string): string => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const weekday = (key: string): string => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

/** "7.4 min", or hours past 90 minutes: "2.1 hr". */
function mins(v: number): string {
  if (v >= 90) return `${(v / 60).toFixed(1)} hr`;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} min`;
}

/** A stored date as a Date: a Firestore Timestamp, or anything `new Date` reads. */
function toDate(value: FirestoreDate | undefined): Date | null {
  if (!value) return null;
  if (typeof value === "object" && "toDate" in value) return value.toDate();
  return new Date(value);
}

// The four steps, in plain words, each with its own colour.
const STEPS: { id: StageId; label: string; color: string }[] = [
  { id: "seen", label: "Finding the job", color: "#6366f1" },
  { id: "scored", label: "Scoring it", color: "#0ea5e9" },
  { id: "started", label: "Opening the form", color: "#f59e0b" },
  { id: "submitted", label: "Filling and submitting", color: "#10b981" },
];

interface SpeedProps {
  data: StageClockData | null;
  nowMs: number;
}

const axis = { tick: CHART.tick, axisLine: false, tickLine: false } as const;
const minutesTick = (v: number) => `${v}m`;

export function SpeedSection({ data, nowMs }: SpeedProps) {
  const all = data?.last7?.all;
  const updated = toDate(data?.updatedAt);
  const late = all?.late || 0;
  const dayKeys = lastSevenDays(nowMs);
  const boards = BOARDS.filter(([id]) => id !== "all" && data?.last7?.[id]);

  // One point per day: the typical total, its 9-in-10 time, each step, and each board's total.
  const points = dayKeys.map((k) => {
    const d = data?.days?.[k];
    const stat = (s: StageStat | undefined, key: "p50" | "p90" = "p50") => (known(s) ? Number(s[key].toFixed(1)) : null);
    return {
      label: `${weekday(k)} ${shortDay(k)}`,
      typical: stat(d?.all?.total),
      most: stat(d?.all?.total, "p90"),
      ...Object.fromEntries(STEPS.map((st) => [st.id, stat(d?.all?.[st.id]) ?? 0])),
      ...Object.fromEntries(boards.map(([id]) => [`b_${id}`, stat(d?.[id]?.total)])),
    };
  });

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-xl font-bold text-gray-900">How fast you apply</h2>
        <p className="mt-1 text-sm text-gray-500">From the moment a job is posted to the moment your application is submitted. Last 7 days.</p>
      </div>
      {!data?.last7 || !all ? (
        <div className="rounded-2xl bg-white p-12 text-center text-gray-400 shadow-sm ring-1 ring-gray-200">No timings yet</div>
      ) : (
        <div className="space-y-4">
          <ChartCard
            label="Time to apply"
            value={known(all.total) ? mins(all.total.p50) : "n/a"}
            hint="typical time from posted to submitted"
            aside={
              <dl className="flex gap-6 text-right">
                {known(all.total) && (
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-widest text-gray-400">9 in 10 within</dt>
                    <dd className="text-sm font-bold tabular-nums text-gray-900">{mins(all.total.p90)}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Applications</dt>
                  <dd className="text-sm font-bold tabular-nums text-gray-900">{(all.n ?? 0).toLocaleString()}</dd>
                </div>
              </dl>
            }
          >
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={points} margin={{ top: 5, right: 5, left: -16, bottom: 5 }}>
                <defs>
                  <linearGradient id="speedTypical" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={CHART.indigo} stopOpacity={0.2} />
                    <stop offset="95%" stopColor={CHART.indigo} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} />
                <XAxis dataKey="label" {...axis} />
                <YAxis {...axis} tickFormatter={minutesTick} />
                <Tooltip content={<ChartTooltip format={mins} />} />
                <Area type="monotone" dataKey="typical" name="Typical" stroke={CHART.indigo} strokeWidth={2} fill="url(#speedTypical)" connectNulls dot={{ r: 3, fill: "#fff", stroke: CHART.indigo, strokeWidth: 2 }} activeDot={{ r: 5 }} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard
              label="Where the time goes"
              hint="typical minutes per step, stacked, day by day"
              aside={<Legend items={STEPS.filter((st) => known(all[st.id])).map((st) => ({ name: st.label, color: st.color, value: mins(all[st.id]!.p50) }))} />}
            >
              <ResponsiveContainer width="100%" height={220}>
                {/* Days with no applications are left out here: a stack cannot show "no data". */}
                <AreaChart data={points.filter((p) => p.typical !== null)} margin={{ top: 5, right: 5, left: -16, bottom: 5 }}>
                  <defs>
                    {STEPS.map((st) => (
                      <linearGradient key={st.id} id={`step-${st.id}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={st.color} stopOpacity={0.45} />
                        <stop offset="95%" stopColor={st.color} stopOpacity={0.08} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} />
                  <XAxis dataKey="label" {...axis} />
                  <YAxis {...axis} tickFormatter={minutesTick} />
                  <Tooltip content={<ChartTooltip format={mins} total />} />
                  {STEPS.map((st) => (
                    <Area key={st.id} type="monotone" stackId="steps" dataKey={st.id} name={st.label} stroke={st.color} strokeWidth={2} fill={`url(#step-${st.id})`} />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard
              label="By job board"
              hint="typical time from posted to submitted on each board"
              aside={<Legend items={boards.map(([id, label]) => ({ name: label, color: CHART.boards[id] || CHART.other, value: known(data.last7?.[id]?.total) ? mins(data.last7![id]!.total!.p50) : "n/a" }))} />}
            >
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={points} margin={{ top: 5, right: 5, left: -16, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} />
                  <XAxis dataKey="label" {...axis} />
                  <YAxis {...axis} tickFormatter={minutesTick} />
                  <Tooltip content={<ChartTooltip format={mins} />} />
                  {boards.map(([id, label]) => (
                    <Line key={id} type="monotone" dataKey={`b_${id}`} name={label} stroke={CHART.boards[id] || CHART.other} strokeWidth={2} connectNulls dot={{ r: 2.5, fill: "#fff", strokeWidth: 2 }} activeDot={{ r: 5 }} />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          <p className="text-xs text-gray-400">
            &ldquo;Typical&rdquo; is the middle application: half were faster, half slower.
            {late > 0 && ` ${late.toLocaleString()} that took over 24 hours are left out.`}
            {updated && ` Last change ${updated.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`}
          </p>
        </div>
      )}
    </div>
  );
}

/** Shown once the timings exist; with showEmpty, also before that. */
export default function SpeedCard({ uid, showEmpty = false }: { uid: string | null | undefined; showEmpty?: boolean }) {
  const [state, setState] = useState<{ loaded: boolean; data: StageClockData | null }>({ loaded: false, data: null });
  // The window of days follows the clock, so the chart rolls over at midnight without a reload.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(
      doc(db, "users", uid, "syncState", "stageClock"),
      (d) => setState({ loaded: true, data: d.exists() ? (d.data() as StageClockData) : null }),
      () => setState({ loaded: true, data: null }),
    );
  }, [uid]);
  if (!uid || !state.loaded) return null;
  if (!state.data && !showEmpty) return null;
  return <SpeedSection data={state.data} nowMs={nowMs} />;
}
