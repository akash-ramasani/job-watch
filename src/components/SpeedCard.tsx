"use client";

import { Skeleton } from "./kit";
import { useEffect, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firestore";
import type { FirestoreDate } from "../types";
import { CHART, LiveDot } from "./charts/ChartKit";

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
// These boards give no time of posting: the backend takes it as 3 minutes before the job was found (stageClock.cjs).
const NO_POSTED_TIME = new Set(["workday", "rippling"]);
// color: on the navy panel; onLight: the same step on a white card (lemon cannot be seen on white).
const STEPS: { id: StageId; label: string; from: string; to: string; color: string; onLight: string }[] = [
  { id: "seen", label: "Finding the job", from: "Posted", to: "Found", color: "#ffffff", onLight: "#1a1919" },
  { id: "scored", label: "Scoring it", from: "Found", to: "Scored", color: "#5683d2", onLight: "#5683d2" },
  { id: "started", label: "Opening the form", from: "Scored", to: "Form open", color: "#f0fa9e", onLight: "#a8b300" },
  { id: "submitted", label: "Filling and submitting", from: "Form open", to: "Submitted", color: "#e4ebf6", onLight: "#112d5b" },
];

interface SpeedProps {
  data: StageClockData | null;
  nowMs: number;
}

/** A smooth line through the points (Catmull-Rom as cubic Béziers), in a 0..100 by 0..100 box. Gaps are bridged. */
function sparkPath(values: (number | null)[], pad = 6): { line: string; area: string; pts: { x: number; y: number; v: number; i: number }[] } {
  const known = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (known.length === 0) return { line: "", area: "", pts: [] };
  const max = Math.max(...known.map((p) => p.v)), min = Math.min(...known.map((p) => p.v));
  const span = max - min || 1;
  const n = Math.max(1, values.length - 1);
  const pts = known.map((p) => ({ ...p, x: (p.i / n) * 100, y: pad + (1 - (p.v - min) / span) * (100 - pad * 2) }));
  if (pts.length === 1) return { line: `M0,${pts[0].y}L100,${pts[0].y}`, area: `M0,${pts[0].y}L100,${pts[0].y}L100,100L0,100Z`, pts };
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6, c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
    d += `C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
  }
  return { line: d, area: `${d}L${pts[pts.length - 1].x},100L${pts[0].x},100Z`, pts };
}

/** A small smooth line with a soft fill under it and a dot on its last point. */
function Spark({ values, color, id, className = "" }: { values: (number | null)[]; color: string; id: string; className?: string }) {
  const { line, area, pts } = sparkPath(values);
  if (!line) return <div className={className} />;
  const last = pts[pts.length - 1];
  return (
    <div className={`relative ${className}`}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible" aria-hidden>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.28" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white/90" style={{ left: `${last.x}%`, top: `${last.y}%`, backgroundColor: color }} />
    </div>
  );
}

const eyebrow = "text-[10px] font-medium uppercase tracking-[0.14em]";

/** The dark panel: the one number, the week as a line, and an application's journey as a track. */
function Journey({ all, week, dayKeys }: { all: BoardStats; week: (number | null)[]; dayKeys: string[] }) {
  const steps = STEPS.map((st) => ({ ...st, stat: all[st.id] })).filter((st): st is typeof st & { stat: StageStat } => known(st.stat));
  const slowest = steps.length ? steps.reduce((a, b) => (b.stat.p50 > a.stat.p50 ? b : a)).id : null;
  const best = week.reduce<number | null>((m, v) => (v !== null && (m === null || v < m) ? v : m), null);
  const trackRef = useRef<HTMLOListElement>(null);
  const runnerRef = useRef<HTMLSpanElement>(null);
  // The light spends on each stretch its share of the whole time (Posted to Found is most of it), not its share of
  // the line's width: a stretch is never narrower than its words, so short steps drew as wide as long ones.
  const pace = steps.map((st) => st.stat.p50).join(",");
  useEffect(() => {
    const track = trackRef.current, runner = runnerRef.current;
    if (!track || !runner || typeof runner.animate !== "function") return undefined;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const times = pace.split(",").map(Number);
    const total = times.reduce((a, b) => a + b, 0);
    if (!(total > 0)) return undefined;
    let anim: Animation | null = null;
    const start = () => {
      anim?.cancel();
      const width = track.getBoundingClientRect().width;
      const items = [...track.children] as HTMLElement[];
      if (!width || items.length !== times.length) return;
      // Each stretch at least MIN_SHARE of the run, so the short ones are still seen; the rest by its share of the time.
      const MIN_SHARE = 0.06, RUN = 0.86; // the light runs for 86% of the cycle, fading in before and out after
      const shares = times.map((t) => t / total);
      const extra = shares.reduce((n, x) => n + Math.max(0, MIN_SHARE - x), 0);
      const big = shares.filter((x) => x > MIN_SHARE).reduce((a, b) => a + b, 0) || 1;
      const timed = shares.map((x) => (x <= MIN_SHARE ? MIN_SHARE : x - (extra * x) / big));
      const frames: Keyframe[] = [{ transform: "translateX(0)", opacity: 0, offset: 0 }, { transform: "translateX(0)", opacity: 1, offset: 0.04 }];
      let at = 0.04;
      items.forEach((li, i) => {
        at += timed[i] * RUN;
        const x = ((li.offsetLeft + li.offsetWidth) / width) * 100;
        frames.push({ transform: `translateX(${x}%)`, opacity: 1, offset: Math.min(at, 0.95) });
      });
      frames.push({ transform: "translateX(100%)", opacity: 0, offset: 1 });
      anim = runner.animate(frames, { duration: 9000, iterations: Infinity, easing: "linear" });
    };
    start();
    const ro = new ResizeObserver(start);
    ro.observe(track);
    return () => { ro.disconnect(); anim?.cancel(); };
  }, [pace]);
  return (
    <div className="relative overflow-hidden rounded-3xl bg-[#1a1919] p-7 text-white sm:p-10">
      {/* the hero's dot grid, faint, fading out to the left */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.14)_1px,transparent_1px)] [background-size:12px_12px] [mask-image:linear-gradient(110deg,transparent_25%,#000_90%)]" />
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-amber-500/25 blur-3xl" />

      <div className="relative grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          <div className="flex items-center gap-3">
            <p className={`${eyebrow} text-white/50`}>Posted to submitted, typically</p>
            <LiveDot />
          </div>
          <p className="mt-3 text-6xl font-medium tracking-[-0.04em] tabular-nums sm:text-7xl">
            {known(all.total) ? mins(all.total.p50).replace(/ (min|hr)$/, "") : "n/a"}
            {known(all.total) && <span className="ml-2 text-2xl font-normal tracking-normal text-white/50">{all.total.p50 >= 90 ? "hours" : "minutes"}</span>}
          </p>
          <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-3 text-sm">
            {known(all.total) && (
              <div><dt className="text-white/45">9 in 10 within</dt><dd className="mt-0.5 font-medium tabular-nums">{mins(all.total.p90)}</dd></div>
            )}
            <div><dt className="text-white/45">Applications</dt><dd className="mt-0.5 font-medium tabular-nums">{(all.n ?? 0).toLocaleString()}</dd></div>
            {best !== null && <div><dt className="text-white/45">Best day</dt><dd className="mt-0.5 font-medium tabular-nums">{mins(best)}</dd></div>}
          </dl>
        </div>

        <div>
          <p className={`${eyebrow} text-white/50`}>This week, day by day</p>
          <Spark values={week} color="#ffffff" id="spark-week" className="mt-3 h-28" />
          <ol className="mt-2 grid grid-cols-7 text-center">
            {dayKeys.map((k, i) => (
              <li key={k} className={i === dayKeys.length - 1 ? "text-white" : "text-white/45"}>
                <span className="block text-[11px]">{weekday(k)}</span>
                <span className="block text-[11px] tabular-nums">{week[i] === null ? "–" : mins(week[i] as number).replace(" min", "m")}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {steps.length > 0 && (
        <div className="relative mt-10 border-t border-white/10 pt-8">
          <p className={`${eyebrow} text-white/50`}>One application&rsquo;s journey</p>
          {/* The journey as a line with a named node at each moment (Posted, Found, Scored, Form open, Submitted).
              Between two nodes sits that stretch's time and what happens in it, centred on the stretch. On wide
              screens a stretch is as long as the step takes (never narrower than its words) and a light runs along
              the line; on small screens the same line runs downwards. */}
          <div className="relative mt-5 hidden lg:block">
            <ol ref={trackRef} className="flex pt-8">
              {steps.map((st, i) => {
                const first = i === 0, last = i === steps.length - 1;
                return (
                  <li key={st.id} className="relative min-w-[10.5rem]" style={{ flexGrow: Math.max(st.stat.p50, 0.01), flexBasis: 0 }}>
                    <span className={`absolute left-0 top-[-2rem] whitespace-nowrap text-xs font-medium text-white/70 ${first ? "" : "-translate-x-1/2"}`}>{st.from}</span>
                    {last && <span className="absolute right-0 top-[-2rem] whitespace-nowrap text-xs font-medium text-white/70">{st.to}</span>}
                    <div className={`h-1.5 ${first ? "rounded-l-full" : ""} ${last ? "rounded-r-full" : ""}`} style={{ backgroundColor: st.color }} aria-hidden />
                    <span aria-hidden className={`absolute left-0 top-[3px] size-3.5 -translate-y-1/2 rounded-full border-[3px] border-[#1a1919] bg-white ${first ? "" : "-translate-x-1/2"}`} />
                    {last && <span aria-hidden className="absolute right-0 top-[3px] size-3.5 -translate-y-1/2 rounded-full border-[3px] border-[#1a1919] bg-white" />}
                    <div className="mt-6 px-3 text-center">
                      <p className="text-2xl font-medium tracking-[-0.02em] tabular-nums">{mins(st.stat.p50)}</p>
                      <p className="mt-1 text-sm text-white/70">{st.label}</p>
                      {st.id === slowest && <p className="mt-2"><span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] text-amber-300">slowest step</span></p>}
                    </div>
                  </li>
                );
              })}
            </ol>
            {/* The light: at the left end of a track as wide as the line, which slides along it, timed by the steps (above). */}
            <span ref={runnerRef} aria-hidden className="pointer-events-none absolute inset-x-0 top-[calc(2rem+3px)] block h-0 opacity-0 motion-reduce:translate-x-full motion-reduce:opacity-100">
              <span className="absolute left-0 top-0 block size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_14px_4px_rgba(255,255,255,0.55)]" />
            </span>
          </div>
          <ol className="mt-6 lg:hidden">
            {steps.map((st, i) => (
              <li key={st.id} className="relative pl-8">
                <span aria-hidden className={`absolute left-[5px] top-2 w-1 rounded-full ${i === steps.length - 1 ? "bottom-2" : "bottom-0"}`} style={{ backgroundColor: st.color }} />
                <span aria-hidden className="absolute left-0 top-[3px] size-3.5 rounded-full border-[3px] border-[#1a1919] bg-white" />
                <p className="text-xs font-medium text-white/70">{st.from}</p>
                <div className="py-5">
                  <p className="text-2xl font-medium tracking-[-0.02em] tabular-nums">{mins(st.stat.p50)}</p>
                  <p className="mt-1 text-sm text-white/70">{st.label}</p>
                  {st.id === slowest && <p className="mt-2"><span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] text-amber-300">slowest step</span></p>}
                </div>
                {i === steps.length - 1 && (
                  <>
                    <span aria-hidden className="absolute bottom-[3px] left-0 size-3.5 rounded-full border-[3px] border-[#1a1919] bg-white" />
                    <p className="text-xs font-medium text-white/70">{st.to}</p>
                  </>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

const panel = "rounded-3xl bg-white p-7 ring-1 ring-[rgba(26,25,25,0.1)] sm:p-9";
const muted = "text-[rgba(26,25,25,0.5)]";

/** A lane per job board: a dot where the typical application lands, a tail out to where 9 in 10 do. */
function Lanes({ last7 }: { last7: BoardTimings }) {
  const rows = BOARDS.filter(([id]) => id !== "all").map(([id, label]) => ({ id, label, s: last7[id] })).filter((r) => r.s);
  const far = Math.max(1, ...rows.map((r) => (known(r.s?.total) ? r.s.total.p90 : 0)));
  const at = (v: number) => `${Math.min(100, Math.sqrt(v / far) * 100)}%`; // square-root scale: the fast end keeps its room
  if (rows.length === 0) return null;
  return (
    <div className={panel}>
      <p className={`${eyebrow} ${muted}`}>Board by board</p>
      <p className={`mt-2 text-sm ${muted}`}>Further left is faster.</p>
      <ul className="mt-9 space-y-10">
        {rows.map(({ id, label, s }) => {
          const t = known(s?.total) ? s.total : null;
          const color = CHART.boards[id] || CHART.other;
          return (
            <li key={id}>
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-base font-medium text-[#1a1919]">{label}</span>
                <span className="text-xl font-medium tabular-nums tracking-[-0.01em] text-[#1a1919]">{t ? mins(t.p50) : <span className={`text-sm font-normal ${muted}`}>Not enough data</span>}</span>
              </div>
              <div className="relative mt-4 h-1.5 rounded-full bg-[rgba(26,25,25,0.06)]">
                {t && (
                  <>
                    <div className="absolute inset-y-0 rounded-full opacity-30" style={{ left: at(t.p50), width: `calc(${at(t.p90)} - ${at(t.p50)})`, backgroundColor: color }} />
                    <span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-4 ring-white" style={{ left: at(t.p50), backgroundColor: color }} />
                  </>
                )}
              </div>
              <p className={`mt-3.5 text-xs tabular-nums ${muted}`}>
                {t && <>9 in 10 within {mins(t.p90)} · </>}
                {(s?.n ?? 0).toLocaleString()} {(s?.n ?? 0) === 1 ? "application" : "applications"}
                {t && NO_POSTED_TIME.has(id) && <> · posted time estimated</>}
              </p>
            </li>
          );
        })}
      </ul>
      <p className={`mt-9 flex items-center gap-2 border-t border-[rgba(26,25,25,0.08)] pt-5 text-xs ${muted}`}>
        <span className="size-2 rounded-full bg-[#1a1919]" aria-hidden /> typical
        <span className="ml-3 h-1 w-6 rounded-full bg-[rgba(26,25,25,0.25)]" aria-hidden /> up to 9 in 10
      </p>
    </div>
  );
}

/** Four small lines, one per step, each on its own scale: which steps are getting faster. */
function StepTrends({ all, days, dayKeys }: { all: BoardStats; days: StageClockData["days"]; dayKeys: string[] }) {
  return (
    <div className={panel}>
      <p className={`${eyebrow} ${muted}`}>Each step, this week</p>
      <p className={`mt-2 text-sm ${muted}`}>{shortDay(dayKeys[0])} to {shortDay(dayKeys[dayKeys.length - 1])}. A falling line is a step getting faster.</p>
      <ul className="mt-5 divide-y divide-[rgba(26,25,25,0.08)]">
        {STEPS.map((st) => {
          const series = dayKeys.map((k) => { const v = days?.[k]?.all?.[st.id]; return known(v) ? v.p50 : null; });
          const pts = series.filter((v): v is number => v !== null);
          const change = pts.length >= 2 ? pts[pts.length - 1] - pts[0] : null;
          const now = all[st.id];
          return (
            <li key={st.id} className="py-7 last:pb-0">
              <div className="flex items-baseline justify-between gap-4">
                <p className="flex items-center gap-2.5 text-base font-medium text-[#1a1919]"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: st.onLight }} aria-hidden />{st.label}</p>
                <p className="text-xl font-medium tabular-nums tracking-[-0.01em] text-[#1a1919]">{known(now) ? mins(now.p50) : "n/a"}</p>
              </div>
              <Spark values={series} color={st.onLight} id={`spark-${st.id}`} className="mt-4 h-12" />
              {change !== null && Math.abs(change) >= 0.05 && (
                <p className={`mt-3.5 text-xs tabular-nums ${change < 0 ? "text-emerald-600" : muted}`}>{change < 0 ? "↓" : "↑"} {mins(Math.abs(change))} {change < 0 ? "faster" : "slower"} than {shortDay(dayKeys[0])}</p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function SpeedSection({ data, nowMs }: SpeedProps) {
  const all = data?.last7?.all;
  const updated = toDate(data?.updatedAt);
  const late = all?.late || 0;
  const dayKeys = lastSevenDays(nowMs);
  const week = dayKeys.map((k) => { const t = data?.days?.[k]?.all?.total; return known(t) ? t.p50 : null; });
  return (
    <div className="font-ramp">
      <div className="mb-6">
        <h2 className="text-[28px] font-medium tracking-[-0.02em] text-[#1a1919]">How fast you apply</h2>
        <p className="mt-1 text-sm text-[rgba(26,25,25,0.6)]">From the moment a job is posted to the moment your application is in. Last 7 days.</p>
      </div>
      {!data?.last7 || !all ? (
        <div className={`${panel} p-12 text-center text-[rgba(26,25,25,0.4)]`}>No timings yet</div>
      ) : (
        <div className="space-y-6">
          <Journey all={all} week={week} dayKeys={dayKeys} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Lanes last7={data.last7} />
            <StepTrends all={all} days={data.days} dayKeys={dayKeys} />
          </div>
          <p className="text-xs text-[rgba(26,25,25,0.45)]">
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
  if (!uid) return null;
  // Loading: the section's shape (its heading, the journey panel, the two panels under it).
  if (!state.loaded) return (
    <div className="font-ramp" role="status" aria-label="Loading how fast you apply">
      <div className="mb-6"><Skeleton className="h-8 w-64" /><Skeleton className="mt-2 h-4 w-[28rem] max-w-full" /></div>
      <div className="space-y-6">
        <Skeleton className="h-[380px] w-full rounded-3xl" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2"><Skeleton className="h-[320px] rounded-3xl" /><Skeleton className="h-[320px] rounded-3xl" /></div>
      </div>
    </div>
  );
  if (!state.data && !showEmpty) return null;
  return <SpeedSection data={state.data} nowMs={nowMs} />;
}
