"use client";

import { Skeleton } from "./kit";
import { useEffect, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firestore";
import type { FirestoreDate } from "../types";
import { LiveDot } from "./charts/ChartKit";

// The stage clock (functions/lib/stageClock.cjs): minutes from a job being
// published to the application being submitted, by stage, per board.
// Reads users/{uid}/syncState/stageClock.

type BoardId = "all" | "greenhouse" | "ashby" | "workday" | "oracle" | "lever" | "rippling";
type StageId = "seen" | "scored" | "started" | "submitted";

/** Minutes spent in one stage: median and 90th percentile. */
interface StageStat {
  p50: number;
  p90: number;
  /** How many applications the stage's times come from. */
  n?: number;
}

/** One board's timings: a stat per stage, the total, and counts. */
interface BoardStats extends Partial<Record<StageId | "total", StageStat>> {
  /** Applications counted. */
  n?: number;
  /** Applications over 24 hours, left out of the timings. */
  late?: number;
  /** How many went in within each span of time, posted to submitted (BAND_LABELS; stageClock.cjs BANDS_MIN). */
  bands?: number[];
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
  ["oracle", "Oracle"],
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

// The spans of time an application is counted in, posted to submitted (the server's BANDS_MIN, stageClock.cjs).
const BAND_LABELS = ["Under 5 min", "5 to 15 min", "15 min to 1 hr", "1 to 4 hr", "4 hr to a day"];
/** Applications with a known posted time: those in the bands and those over a day. Null before the server sends bands. */
function measured(s: BoardStats | null | undefined): { quick: number; total: number } | null {
  const b = s?.bands;
  if (!b || b.length !== BAND_LABELS.length) return null;
  const total = b.reduce((a, x) => a + x, 0) + (s?.late || 0);
  return total > 0 ? { quick: b[0] + b[1], total } : null;
}
const pct = (n: number, of: number): number => (of > 0 ? Math.round((n / of) * 100) : 0);
// A typical time from fewer applications than this says little (one Oracle application read "10.9 hr").
const MIN_FOR_TYPICAL = 3;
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
  const bestDay = best === null ? "" : weekday(dayKeys[week.indexOf(best)]);
  const m = measured(all);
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
            {/* "9 in 10 within 4.4 hr" was not understood (the owner, 2026-12-12): the share that is in quickly says it. */}
            {m && <div><dt className="text-white/45">In within 15 minutes</dt><dd className="mt-0.5 font-medium tabular-nums">{pct(m.quick, m.total)}%</dd></div>}
            <div><dt className="text-white/45">Applications</dt><dd className="mt-0.5 font-medium tabular-nums">{(m ? m.total : all.n ?? 0).toLocaleString()}</dd></div>
            {best !== null && <div><dt className="text-white/45">Fastest day</dt><dd className="mt-0.5 font-medium tabular-nums">{bestDay}, {mins(best)}</dd></div>}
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

const INK = "#1a1919";
const SOFT = "rgba(26,25,25,0.16)"; // what is left out of the times: drawn, but quiet

/**
 * How quickly applications go in: one bar per span of time, in order, with its share and its count. In place of
 * "9 in 10 within": the whole spread is on the page, and the slow ones are a bar, not a statistic.
 */
function Bands({ all }: { all: BoardStats }) {
  const m = measured(all);
  if (!m || !all.bands) return null;
  const rows = [...all.bands.map((n, i) => ({ label: BAND_LABELS[i], n, out: false })), { label: "Over a day", n: all.late || 0, out: true }];
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className={panel}>
      <p className={`${eyebrow} ${muted}`}>How quickly they go in</p>
      <p className="mt-3 text-[22px] font-medium leading-snug tracking-[-0.01em] text-[#1a1919]">
        {pct(m.quick, m.total)}% of your applications are in within 15 minutes of the job being posted.
      </p>
      <ul className="mt-7 space-y-3.5">
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-center gap-3" title={`${r.label}: ${r.n.toLocaleString()} of ${m.total.toLocaleString()} applications`}>
            <span className={`text-sm ${r.out ? muted : "text-[#1a1919]"}`}>{r.label}</span>
            <span className="flex items-center gap-2.5">
              {r.n > 0 && <span aria-hidden className="h-5 min-w-[2px] rounded-r" style={{ width: `calc((100% - 6rem) * ${r.n / max})`, backgroundColor: r.out ? SOFT : INK }} />}
              <span className="whitespace-nowrap text-sm tabular-nums"><span className="font-medium text-[#1a1919]">{pct(r.n, m.total)}%</span> <span className={muted}>{r.n.toLocaleString()}</span></span>
            </span>
          </li>
        ))}
      </ul>
      <p className={`mt-7 border-t border-[rgba(26,25,25,0.08)] pt-5 text-xs leading-relaxed ${muted}`}>
        {m.total.toLocaleString()} applications, last 7 days. &ldquo;Over a day&rdquo; are jobs posted more than a day before you applied
        (older postings, or ones that waited). They are left out of the typical time.
      </p>
    </div>
  );
}

/**
 * How many applications each day's time is drawn from: a column per day, those timed (in within a day) and, above
 * them and quiet, those over a day. A day with one application read "3.5 hr" (2026-12-12): this is the card that
 * shows why.
 */
function Volume({ days, dayKeys }: { days: StageClockData["days"]; dayKeys: string[] }) {
  const cols = dayKeys.map((k) => {
    const a = days?.[k]?.all;
    const late = a?.late || 0;
    const on = a?.bands ? a.bands.reduce((x, y) => x + y, 0) : a?.n || 0;
    return { k, on, late, total: on + late };
  });
  const max = Math.max(1, ...cols.map((c) => c.total));
  const PLOT = 150; // px
  const h = (n: number) => (n > 0 ? Math.max(2, Math.round((n / max) * PLOT)) : 0);
  return (
    <div className={panel}>
      <p className={`${eyebrow} ${muted}`}>Applications behind each day</p>
      <p className={`mt-2 text-sm ${muted}`}>How many each day&rsquo;s time comes from. A day with only a few can swing a lot.</p>
      <ol className="mt-8 grid grid-cols-7 items-end border-b border-[rgba(26,25,25,0.12)]" style={{ height: PLOT + 28 }}>
        {cols.map((c) => (
          <li key={c.k} tabIndex={0} aria-label={`${weekday(c.k)} ${shortDay(c.k)}: ${c.on} timed, ${c.late} over a day`} className="group relative flex h-full flex-col items-center justify-end outline-none">
            <span className={`mb-1.5 text-xs font-medium tabular-nums ${c.total ? "text-[#1a1919]" : muted}`}>{c.total ? c.total.toLocaleString() : "0"}</span>
            <span className="flex w-6 flex-col gap-0.5 group-hover:opacity-80 group-focus-visible:opacity-80" aria-hidden>
              {c.late > 0 && <span className="rounded-t" style={{ height: h(c.late), backgroundColor: SOFT }} />}
              {c.on > 0 && <span className={c.late > 0 ? "" : "rounded-t"} style={{ height: h(c.on), backgroundColor: INK }} />}
            </span>
            <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-[#1a1919] px-3 py-2 text-left text-xs text-white shadow-lg group-hover:block group-focus-visible:block">
              <span className="block text-[11px] text-white/60">{weekday(c.k)}, {shortDay(c.k)}</span>
              <span className="mt-0.5 block tabular-nums"><span className="font-medium">{c.on.toLocaleString()}</span> timed</span>
              <span className="block tabular-nums"><span className="font-medium">{c.late.toLocaleString()}</span> over a day</span>
            </span>
          </li>
        ))}
      </ol>
      <ol className="mt-2 grid grid-cols-7 text-center">
        {cols.map((c, i) => (
          <li key={c.k} className={`text-[11px] ${i === cols.length - 1 ? "font-medium text-[#1a1919]" : muted}`}>{weekday(c.k)}</li>
        ))}
      </ol>
      <p className={`mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[rgba(26,25,25,0.08)] pt-5 text-xs ${muted}`}>
        <span className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ backgroundColor: INK }} aria-hidden /> Timed (in within a day)</span>
        <span className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ backgroundColor: SOFT }} aria-hidden /> Over a day (left out of the times)</span>
      </p>
    </div>
  );
}

/**
 * Job board by job board: one bar per board, as long as its typical time, fastest first. In place of the lanes (a
 * dot with a tail, on a square-root scale), which took explaining.
 */
function Boards({ last7 }: { last7: BoardTimings }) {
  const rows = BOARDS.filter(([id]) => id !== "all")
    .map(([id, label]) => { const s = last7[id]; const t = s && known(s.total) && (s.total.n ?? 0) >= MIN_FOR_TYPICAL ? s.total : null; return { id, label, s, t }; })
    .filter((r) => r.s)
    .sort((a, b) => (a.t ? a.t.p50 : Infinity) - (b.t ? b.t.p50 : Infinity));
  if (rows.length === 0) return null;
  const max = Math.max(1, ...rows.map((r) => (r.t ? r.t.p50 : 0)));
  return (
    <div className={panel}>
      <p className={`${eyebrow} ${muted}`}>Job board by job board</p>
      <p className={`mt-2 text-sm ${muted}`}>Typical time from posted to submitted, fastest first. A shorter bar is faster.</p>
      {/* One list on one baseline, so the bars compare by eye. */}
      <ul className="mt-8 space-y-7">
        {rows.map(({ id, label, s, t }) => {
          const m = measured(s);
          const count = m ? m.total : (s?.n ?? 0) + (s?.late ?? 0);
          return (
            <li key={id} className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5">
              <span className="text-base font-medium text-[#1a1919]">{label}</span>
              <span className="flex items-center gap-2.5">
                {t && <span aria-hidden className="h-5 min-w-[2px] rounded-r" style={{ width: `calc((100% - 5rem) * ${t.p50 / max})`, backgroundColor: INK }} />}
                <span className={`whitespace-nowrap tabular-nums ${t ? "text-base font-medium text-[#1a1919]" : `text-sm ${muted}`}`}>{t ? mins(t.p50) : "Too few to say"}</span>
              </span>
              <p className={`col-start-2 text-xs tabular-nums ${muted}`}>
                {count.toLocaleString()} {count === 1 ? "application" : "applications"}
                {m && t && <> · {pct(m.quick, m.total)}% in within 15 min</>}
                {(s?.late ?? 0) > 0 && <> · {(s?.late ?? 0).toLocaleString()} over a day</>}
                {t && NO_POSTED_TIME.has(id) && <> · posted time estimated</>}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Four small lines, one per step, each on its own scale: which steps are getting faster. */
function StepTrends({ all, days, dayKeys }: { all: BoardStats; days: StageClockData["days"]; dayKeys: string[] }) {
  return (
    <div className={`${panel} flex flex-col`}>
      <p className={`${eyebrow} ${muted}`}>Each step, this week</p>
      <p className={`mt-2 text-sm ${muted}`}>{shortDay(dayKeys[0])} to {shortDay(dayKeys[dayKeys.length - 1])}. A falling line is a step getting faster.</p>
      <ul className="mt-5 flex flex-1 flex-col justify-between divide-y divide-[rgba(26,25,25,0.08)]">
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
          {/* Left: how quickly they go in, and how many each day's time comes from. Right: each step over the week.
              Then the boards, across the page. (The owner, 2026-12-12: the lanes and "9 in 10" were confusing.) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="flex flex-col gap-6">
              <Bands all={all} />
              <Volume days={data.days} dayKeys={dayKeys} />
            </div>
            <StepTrends all={all} days={data.days} dayKeys={dayKeys} />
          </div>
          <Boards last7={data.last7} />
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
  // Loading: the section's shape (its heading, the journey panel, the two columns under it, the boards).
  if (!state.loaded) return (
    <div className="font-ramp" role="status" aria-label="Loading how fast you apply">
      <div className="mb-6"><Skeleton className="h-8 w-64" /><Skeleton className="mt-2 h-4 w-[28rem] max-w-full" /></div>
      <div className="space-y-6">
        <Skeleton className="h-[380px] w-full rounded-3xl" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2"><Skeleton className="h-[640px] rounded-3xl" /><Skeleton className="h-[640px] rounded-3xl" /></div>
        <Skeleton className="h-[260px] w-full rounded-3xl" />
      </div>
    </div>
  );
  if (!state.data && !showEmpty) return null;
  return <SpeedSection data={state.data} nowMs={nowMs} />;
}
