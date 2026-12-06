"use client";

import React, { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import type { FirestoreDate } from "../types";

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
const STAGES: [StageId, string][] = [
  ["seen", "Published to seen"],
  ["scored", "Seen to scored"],
  ["started", "Scored to started"],
  ["submitted", "Started to submitted"],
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

/** "6.4 (17)": median, then the 90th percentile; "n/a" when the stage is unknown. */
function StageCell({ stage, slowest }: { stage: StageStat | undefined; slowest?: boolean }) {
  if (!known(stage)) return <span className="text-gray-300">n/a</span>;
  return (
    <span className={slowest ? "inline-block rounded-md bg-indigo-50 px-2 py-0.5 font-bold text-gray-900" : "text-gray-700"}>
      {stage.p50.toFixed(1)} <span className={slowest ? "font-semibold text-gray-600" : "text-gray-400"}>({Math.round(stage.p90)})</span>
    </span>
  );
}

/** One bar per day: the median total that day. An empty day keeps its place. */
function DayBars({ days, dayKeys, board }: { days: StageClockData["days"]; dayKeys: string[]; board: BoardId }) {
  const values: (number | null)[] = dayKeys.map((k) => { const t = days?.[k]?.[board]?.total; return known(t) ? t.p50 : null; });
  const max = Math.max(0, ...values.filter((v): v is number => v !== null));
  if (!max) return <span className="text-gray-300">n/a</span>;
  return (
    <div className="flex h-7 items-end gap-[2px]" role="img" aria-label={`Median total by day: ${dayKeys.map((k, i) => { const v = values[i]; return `${shortDay(k)} ${v === null ? "none" : v.toFixed(1)}`; }).join(", ")}`}>
      {values.map((v, i) => (
        <div key={dayKeys[i]} className="group relative flex h-full w-3 items-end">
          {v === null
            ? <div className="h-px w-full bg-gray-200" />
            : <div className="w-full rounded-t-[3px] bg-indigo-500 group-hover:bg-indigo-700" style={{ height: `${Math.max(8, (v / max) * 100)}%` }} />}
          <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-[11px] font-medium text-white shadow-lg group-hover:block">
            {shortDay(dayKeys[i])}: {v === null ? "none" : `${v.toFixed(1)} min`}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A stored date as a Date: a Firestore Timestamp, or anything `new Date` reads. */
function toDate(value: FirestoreDate | undefined): Date | null {
  if (!value) return null;
  if (typeof value === "object" && "toDate" in value) return value.toDate();
  return new Date(value);
}

interface SpeedProps {
  data: StageClockData | null;
  nowMs: number;
}

export function SpeedTable({ data, nowMs }: SpeedProps) {
  const dayKeys = lastSevenDays(nowMs);
  const rows = BOARDS.map(([id, label]) => ({ id, label, s: data?.last7?.[id] })).filter((r) => r.id === "all" || r.s);
  const updated = toDate(data?.updatedAt);
  const late = data?.last7?.all?.late || 0;
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-100">
          <thead className="bg-gray-50/50 text-[10px] font-black uppercase tracking-widest text-gray-400">
            <tr>
              <th className="px-6 py-4 text-left rounded-tl-2xl">Board</th>
              <th className="px-4 py-4 text-right">Applications</th>
              {STAGES.map(([id, label]) => <th key={id} className="px-4 py-4 text-right">{label}</th>)}
              <th className="px-4 py-4 text-right">Total</th>
              <th className="px-6 py-4 text-left rounded-tr-2xl">Total by day</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50 text-sm tabular-nums">
            {rows.map(({ id, label, s }) => {
              const slowest = STAGES.map(([k]) => k).filter((k) => known(s?.[k])).sort((a, b) => (s?.[b]?.p50 ?? 0) - (s?.[a]?.p50 ?? 0))[0];
              return (
                <tr key={id} className="hover:bg-indigo-50/30 transition-colors">
                  <td className="px-6 py-3 whitespace-nowrap font-bold text-gray-900">{label}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-right text-gray-700">{s?.n ?? 0}</td>
                  {STAGES.map(([k]) => (
                    <td key={k} className="px-4 py-3 whitespace-nowrap text-right"><StageCell stage={s?.[k]} slowest={k === slowest} /></td>
                  ))}
                  <td className="px-4 py-3 whitespace-nowrap text-right font-semibold"><StageCell stage={s?.total} /></td>
                  <td className="px-6 py-3"><DayBars days={data?.days} dayKeys={dayKeys} board={id} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-gray-50 px-6 py-3 text-xs text-gray-400">
        Minutes: median (90th percentile). The slowest stage in each row is marked. Bars: {shortDay(dayKeys[0])} to {shortDay(dayKeys[6])}.
        {late > 0 && ` ${late} over 24 hours left out.`}
        {updated && ` Updated ${updated.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`}
      </p>
    </div>
  );
}

export function SpeedSection({ data, nowMs }: SpeedProps) {
  const empty = !data || !data.last7 || !data.last7.all;
  return (
    <div>
      <div className="mb-6">
        <h2 className="text-[10px] font-black uppercase tracking-[0.25em] text-indigo-600 mb-1">Speed</h2>
        <p className="text-xl font-bold text-gray-900">From published to submitted</p>
        <p className="mt-1 text-sm text-gray-500">Where the minutes went, last 7 days.</p>
      </div>
      {empty
        ? <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-12 text-center text-gray-400">No timings yet</div>
        : <SpeedTable data={data} nowMs={nowMs} />}
    </div>
  );
}

/** Shown once the timings exist; with showEmpty, also before that. */
export default function SpeedCard({ uid, showEmpty = false }: { uid: string | null | undefined; showEmpty?: boolean }) {
  const [state, setState] = useState<{ loaded: boolean; data: StageClockData | null }>({ loaded: false, data: null });
  const [nowMs] = useState(() => Date.now());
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
