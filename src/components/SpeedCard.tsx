"use client";

import { useEffect, useState } from "react";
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

// The four steps, in plain words, each with its own colour (the bar, the list
// and the legend all use it).
const STEPS: { id: StageId; label: string; detail: string; color: string }[] = [
  { id: "seen", label: "Finding the job", detail: "from posted to spotted by JobWatch", color: "bg-indigo-600" },
  { id: "scored", label: "Scoring it", detail: "matching it against your resume", color: "bg-sky-500" },
  { id: "started", label: "Opening the form", detail: "from scored to the application opened", color: "bg-amber-500" },
  { id: "submitted", label: "Filling and submitting", detail: "from form opened to submitted", color: "bg-emerald-500" },
];

interface SpeedProps {
  data: StageClockData | null;
  nowMs: number;
}

const cardCls = "rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-200";
const cardTitleCls = "text-sm font-semibold text-gray-900";
const cardHintCls = "mt-0.5 text-xs text-gray-500";

/** The headline number, and where a typical application's minutes go, step by step. */
function Summary({ all }: { all: BoardStats }) {
  const steps = STEPS.map((st) => ({ ...st, stat: all[st.id] })).filter((st): st is typeof st & { stat: StageStat } => known(st.stat));
  const sum = steps.reduce((n, st) => n + st.stat.p50, 0);
  const slowest = steps.length ? steps.reduce((a, b) => (b.stat.p50 > a.stat.p50 ? b : a)).id : null;
  return (
    <div className={cardCls}>
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div>
          <p className="text-xs font-medium text-gray-500">Typical time from posted to submitted</p>
          <p className="mt-1 text-5xl font-bold tracking-tight text-gray-900 tabular-nums">{known(all.total) ? mins(all.total.p50) : "n/a"}</p>
        </div>
        <dl className="flex gap-8 text-sm">
          {known(all.total) && (
            <div>
              <dt className="text-xs text-gray-500">9 out of 10 are done within</dt>
              <dd className="mt-0.5 text-lg font-semibold text-gray-900 tabular-nums">{mins(all.total.p90)}</dd>
            </div>
          )}
          <div>
            <dt className="text-xs text-gray-500">Applications counted</dt>
            <dd className="mt-0.5 text-lg font-semibold text-gray-900 tabular-nums">{(all.n ?? 0).toLocaleString()}</dd>
          </div>
        </dl>
      </div>

      {steps.length > 0 && (
        <div className="mt-8">
          <p className={cardTitleCls}>Where the time goes</p>
          <p className={cardHintCls}>The typical minutes each step takes, in order.</p>
          <div className="mt-4 flex h-3 w-full gap-0.5 overflow-hidden rounded-full" role="img" aria-label={steps.map((st) => `${st.label}: ${mins(st.stat.p50)}`).join(", ")}>
            {steps.map((st) => <div key={st.id} className={st.color} style={{ width: `${(st.stat.p50 / sum) * 100}%` }} />)}
          </div>
          <ol className="mt-5 grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((st, i) => (
              <li key={st.id} className="flex gap-3">
                <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${st.color}`} aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">
                    <span className="text-gray-400">{i + 1}.</span> {st.label}
                    {st.id === slowest && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200">Slowest</span>}
                  </p>
                  <p className="mt-0.5 text-lg font-semibold text-gray-900 tabular-nums">{mins(st.stat.p50)}</p>
                  <p className="text-xs text-gray-500">{st.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** One row per job board: a bar for its typical time, so the fast and slow ones stand out. */
function ByBoard({ last7 }: { last7: BoardTimings }) {
  const rows = BOARDS.filter(([id]) => id !== "all").map(([id, label]) => ({ id, label, s: last7[id] })).filter((r) => r.s);
  const max = Math.max(0, ...rows.map((r) => (known(r.s?.total) ? r.s.total.p50 : 0)));
  if (rows.length === 0) return null;
  return (
    <div className={cardCls}>
      <p className={cardTitleCls}>By job board</p>
      <p className={cardHintCls}>Typical time from posted to submitted on each board. Shorter is better.</p>
      <ul className="mt-5 space-y-4">
        {rows.map(({ id, label, s }) => {
          const total = known(s?.total) ? s.total.p50 : null;
          return (
            <li key={id} className="grid grid-cols-[6.5rem_1fr_13rem] items-center gap-4 text-sm">
              <span className="font-medium text-gray-900">{label}</span>
              <div className="h-2.5 rounded-full bg-gray-100">
                {total !== null && max > 0 && <div className="h-full rounded-full bg-indigo-600" style={{ width: `${Math.max(2, (total / max) * 100)}%` }} />}
              </div>
              <span className="whitespace-nowrap text-right tabular-nums">
                {total !== null ? <span className="font-semibold text-gray-900">{mins(total)}</span> : <span className="text-gray-400">Not enough data</span>}
                <span className="ml-2 text-xs text-gray-500">{(s?.n ?? 0).toLocaleString()} {(s?.n ?? 0) === 1 ? "application" : "applications"}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The last seven days as seven labelled bars. A day with nothing keeps its place. */
function ByDay({ days, dayKeys }: { days: StageClockData["days"]; dayKeys: string[] }) {
  const values: (number | null)[] = dayKeys.map((k) => { const t = days?.[k]?.all?.total; return known(t) ? t.p50 : null; });
  const max = Math.max(0, ...values.filter((v): v is number => v !== null));
  if (!max) return null;
  return (
    <div className={cardCls}>
      <p className={cardTitleCls}>Day by day</p>
      <p className={cardHintCls}>Typical time from posted to submitted, each of the last 7 days.</p>
      <ol className="mt-5 grid grid-cols-7 gap-2 sm:gap-4">
        {values.map((v, i) => (
          <li key={dayKeys[i]} className="flex flex-col items-center">
            <span className="text-xs font-semibold text-gray-900 tabular-nums">{v === null ? "–" : mins(v)}</span>
            <div className="mt-1.5 flex h-24 w-full max-w-12 items-end rounded-md bg-gray-50">
              {v !== null && <div className="w-full rounded-md bg-indigo-600" style={{ height: `${Math.max(6, (v / max) * 100)}%` }} />}
            </div>
            <span className="mt-2 text-xs font-medium text-gray-700">{weekday(dayKeys[i])}</span>
            <span className="text-[11px] text-gray-400">{shortDay(dayKeys[i])}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SpeedSection({ data, nowMs }: SpeedProps) {
  const all = data?.last7?.all;
  const updated = toDate(data?.updatedAt);
  const late = all?.late || 0;
  return (
    <div>
      <div className="mb-6">
        <h2 className="text-xl font-bold text-gray-900">How fast you apply</h2>
        <p className="mt-1 text-sm text-gray-500">From the moment a job is posted to the moment your application is submitted. Last 7 days.</p>
      </div>
      {!data?.last7 || !all ? (
        <div className={`${cardCls} p-12 text-center text-gray-400`}>No timings yet</div>
      ) : (
        <div className="space-y-4">
          <Summary all={all} />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ByBoard last7={data.last7} />
            <ByDay days={data.days} dayKeys={lastSevenDays(nowMs)} />
          </div>
          <p className="text-xs text-gray-400">
            &ldquo;Typical&rdquo; is the middle application: half were faster, half slower.
            {late > 0 && ` ${late.toLocaleString()} that took over 24 hours are left out.`}
            {updated && ` Updated ${updated.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`}
          </p>
        </div>
      )}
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
