import React, { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";

// The stage clock (functions/lib/stageClock.cjs): minutes from a job being
// published to the application being submitted, by stage, per board.
// Reads users/{uid}/syncState/stageClock.

const BOARDS = [
  ["all", "All boards"],
  ["greenhouse", "Greenhouse"],
  ["ashby", "Ashby"],
  ["workday", "Workday"],
  ["lever", "Lever"],
];
const STAGES = [
  ["seen", "Published to seen"],
  ["scored", "Seen to scored"],
  ["started", "Scored to started"],
  ["submitted", "Started to submitted"],
];
const DAY_MS = 86400000;
const pacificDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });

/** The last 7 Pacific day keys, oldest first. */
function lastSevenDays(nowMs) {
  const keys = [];
  for (let i = 0; keys.length < 7 && i < 10; i++) {
    const k = pacificDay.format(new Date(nowMs - i * DAY_MS));
    if (!keys.includes(k)) keys.push(k);
  }
  return keys.reverse();
}

const known = (s) => s && Number.isFinite(s.p50);
const shortDay = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "6.4 (17)": median, then the 90th percentile; "n/a" when the stage is unknown. */
function StageCell({ stage, slowest }) {
  if (!known(stage)) return <span className="text-gray-300">n/a</span>;
  return (
    <span className={slowest ? "inline-block rounded-md bg-indigo-50 px-2 py-0.5 font-bold text-gray-900" : "text-gray-700"}>
      {stage.p50.toFixed(1)} <span className={slowest ? "font-semibold text-gray-600" : "text-gray-400"}>({Math.round(stage.p90)})</span>
    </span>
  );
}

/** One bar per day: the median total that day. An empty day keeps its place. */
function DayBars({ days, dayKeys, board }) {
  const values = dayKeys.map((k) => { const t = days?.[k]?.[board]?.total; return known(t) ? t.p50 : null; });
  const max = Math.max(0, ...values.filter((v) => v !== null));
  if (!max) return <span className="text-gray-300">n/a</span>;
  return (
    <div className="flex h-7 items-end gap-[2px]" role="img" aria-label={`Median total by day: ${dayKeys.map((k, i) => `${shortDay(k)} ${values[i] === null ? "none" : values[i].toFixed(1)}`).join(", ")}`}>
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

export function SpeedTable({ data, nowMs }) {
  const dayKeys = lastSevenDays(nowMs);
  const rows = BOARDS.map(([id, label]) => ({ id, label, s: data?.last7?.[id] })).filter((r) => r.id === "all" || r.s);
  const updated = data?.updatedAt?.toDate ? data.updatedAt.toDate() : data?.updatedAt ? new Date(data.updatedAt) : null;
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
              const slowest = STAGES.map(([k]) => k).filter((k) => known(s?.[k])).sort((a, b) => s[b].p50 - s[a].p50)[0];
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

export function SpeedSection({ data, nowMs }) {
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
export default function SpeedCard({ uid, showEmpty = false }) {
  const [state, setState] = useState({ loaded: false, data: null });
  const [nowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(
      doc(db, "users", uid, "syncState", "stageClock"),
      (d) => setState({ loaded: true, data: d.exists() ? d.data() : null }),
      () => setState({ loaded: true, data: null }),
    );
  }, [uid]);
  if (!uid || !state.loaded) return null;
  if (!state.data && !showEmpty) return null;
  return <SpeedSection data={state.data} nowMs={nowMs} />;
}
