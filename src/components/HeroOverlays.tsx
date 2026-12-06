"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { doc, onSnapshot, getDoc } from "firebase/firestore";
import { db } from "../firebase";
import { ADMIN_UID } from "../lib/constants";
import { isRelatedJob, useJobTypes, needsSponsorship } from "../lib/jobRelevance";
import { titleCase } from "../lib/titleCase";
import type { AuthUser, FirestoreDate, JobScoreEntry, UserMeta } from "../types";
import type { BubblePosition, BubblePositions, CompanyStatsDoc, MapClustersDoc, RecentJob, RecentJobsDoc } from "../types/landing";

/* ── Utility helpers ──────────────────────────────────────── */

function greetingFor(hour: number): string {
  if (hour < 5) return "Working late";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  if (hour < 21) return "Good evening";
  return "Working late";
}

function timeOfDayClass(hour: number): string {
  // Returns a subtle backdrop gradient tint based on hour of day
  if (hour >= 5 && hour < 11) return "hero-tint-morning";
  if (hour >= 11 && hour < 17) return "hero-tint-day";
  if (hour >= 17 && hour < 21) return "hero-tint-sunset";
  return "hero-tint-night";
}

/**
 * Epoch millis of a stored time: a Firestore Timestamp (what the sync writes),
 * a `{ seconds, nanoseconds }` object, a Date, epoch millis or a date string.
 * 0 when there is none or it cannot be read.
 */
function timeMillis(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return value.getTime() || 0;
  if (typeof value === "string") return Date.parse(value) || 0;
  if (typeof value === "object") {
    const v = value as { toMillis?: unknown; toDate?: unknown; seconds?: unknown; _seconds?: unknown };
    if (typeof v.toMillis === "function") return Number(v.toMillis.call(value)) || 0;
    if (typeof v.toDate === "function") return (v.toDate.call(value) as Date).getTime() || 0;
    const seconds = Number(v.seconds ?? v._seconds);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  }
  return 0;
}

function relativeTime(ts: FirestoreDate | null | undefined): string {
  const ms = timeMillis(ts);
  if (!ms) return "N/A";
  const diffMs = Date.now() - ms;
  const sec = Math.max(1, Math.floor(diffMs / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}

function startOfTodayTs(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/* ── Animated tickering number ────────────────────────────── */

interface TickerProps {
  value: number;
  /** Length of the count animation in milliseconds. */
  duration?: number;
}

function Ticker({ value, duration = 1200 }: TickerProps) {
  const [display, setDisplay] = useState(0);
  const fromRef = useRef(0);

  useEffect(() => {
    const from = fromRef.current;
    const to = value || 0;
    const start = performance.now();
    let raf: number;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (t < 1) raf = requestAnimationFrame(step);
      else fromRef.current = to;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return <span>{display.toLocaleString()}</span>;
}

/* ── Hero Overlays — all floating glass cards over the map ── */

export interface HeroOverlaysProps {
  user?: AuthUser | null;
  userMeta?: UserMeta | null;
  /** Screen positions of the map's bubbles (from HeroUSMap), keyed by "City|ST". */
  bubblePositions?: BubblePositions;
}

// Stable default, so the memo that reads the positions is not reset on every render.
const NO_POSITIONS: BubblePositions = {};

export default function HeroOverlays({ user, userMeta, bubblePositions = NO_POSITIONS }: HeroOverlaysProps) {
  const firstName =
    userMeta?.firstName || user?.displayName?.split(" ")[0] || "there";

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const hour = now.getHours();
  const greeting = greetingFor(hour);

  /* ── Live job feed (most recent 20 related to this user) ── */
  // Reads the shared recentJobs list (one document, newest first) and keeps
  // only jobs related to this user, like the Jobs page does.
  const [allRecent, setAllRecent] = useState<RecentJob[]>([]);
  const [myScores, setMyScores] = useState<Record<string, JobScoreEntry>>({});
  const jobTypes = useJobTypes(user?.uid);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, "users", ADMIN_UID, "aggregations", "recentJobs"),
      (snap) => {
        const jobs = (snap.data() as RecentJobsDoc | undefined)?.jobs;
        setAllRecent(Array.isArray(jobs) ? jobs : []);
      },
      (err) => console.warn("HeroOverlays: recent jobs subscription failed", err),
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user?.uid) return undefined;
    return onSnapshot(
      doc(db, "users", user.uid, "aggregations", "myJobScores"),
      (snap) => setMyScores((snap.data() as { scores?: Record<string, JobScoreEntry> } | undefined)?.scores || {}),
      () => setMyScores({}),
    );
  }, [user?.uid]);

  // Live totals for the counter strip: companies with open roles and open
  // postings, from the shared rollups every signed-in user can read.
  const [live, setLive] = useState({ companies: 0, jobs: 0 });
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getDoc(doc(db, "users", ADMIN_UID, "aggregations", "companyStats")),
      getDoc(doc(db, "users", ADMIN_UID, "aggregations", "mapClusters")),
    ]).then(([companies, clusters]) => {
      if (cancelled) return;
      setLive({
        companies: Number((companies.data() as CompanyStatsDoc | undefined)?.totalCompanies) || 0,
        jobs: Number((clusters.data() as MapClustersDoc | undefined)?.totalJobs) || 0,
      });
    }).catch((err) => console.warn("HeroOverlays: live totals failed", err));
    return () => { cancelled = true; };
  }, []);

  const recentJobs = useMemo(
    () => (jobTypes === null ? [] : allRecent.filter((j) => isRelatedJob(j, myScores[j.id], jobTypes, { needsSponsorship: needsSponsorship(userMeta) })).slice(0, 20)),
    [allRecent, myScores, jobTypes, userMeta]
  );

  // Pulse when a new related job arrives: the newest job's id changes.
  const flashKey = recentJobs[0]?.id || "none";

  /* ── Derived personal stats ─────────────────────────────── */
  const stats = useMemo(() => {
    const todayStart = startOfTodayTs();
    let today = 0;
    let lastTs: number | null = null;
    for (const j of recentJobs) {
      // A Firestore Timestamp in the documents the sync writes; epoch millis also read.
      const ts = timeMillis(j.sourceUpdatedTs);
      if (ts >= todayStart) today += 1;
      if (!lastTs || ts > lastTs) lastTs = ts;
    }
    return {
      today,
      lastTs: lastTs ? new Date(lastTs) : null,
      tracked: recentJobs.length,
    };
  }, [recentJobs]);

  /* ── Cycling ticker for "live" card ─────────────────────── */
  const [tickerIdx, setTickerIdx] = useState(0);
  useEffect(() => {
    if (recentJobs.length === 0) return;
    const id = setInterval(
      () => setTickerIdx((i) => (i + 1) % Math.min(5, recentJobs.length)),
      3500,
    );
    return () => clearInterval(id);
  }, [recentJobs.length]);

  const tickerJob = recentJobs[tickerIdx];

  /* ── Pin live ticker over the matching bubble on the map ── */
  // Match the ticker job's location text against known bubble cities (by longest
  // substring hit). Falls back to a fixed left position if no match is found.
  const tickerPin = useMemo(() => {
    if (!tickerJob) return null;
    const loc = (tickerJob.locationName || "").toLowerCase();
    if (!loc) return null;
    const keys = Object.keys(bubblePositions);
    if (keys.length === 0) return null;
    let best: BubblePosition | null = null;
    for (const k of keys) {
      const pos = bubblePositions[k];
      const cityLower = pos.city.toLowerCase();
      if (loc.includes(cityLower)) {
        if (!best || cityLower.length > best.city.toLowerCase().length) {
          best = pos;
        }
      }
    }
    return best;
  }, [tickerJob, bubblePositions]);

  /* ── Alert health ────────────────────────────────────────── */
  // Push notifications are the only alert channel. They are on when a device
  // is registered for them (the Profile page writes `fcmTokens`).
  const pushTokens = (userMeta as { fcmTokens?: unknown } | null | undefined)?.fcmTokens;
  const pushOn = Array.isArray(pushTokens) && pushTokens.length > 0;

  const isEmpty = recentJobs.length === 0;

  return (
    <div className={`hero-overlays pointer-events-none absolute inset-0 z-20 ${timeOfDayClass(hour)}`}>
      {/* Flash on new job */}
      <AnimatePresence>
        <motion.div
          key={flashKey}
          initial={{ opacity: 0.35 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 1.2 }}
          className="absolute inset-0 bg-emerald-200/30 pointer-events-none"
        />
      </AnimatePresence>

      {/* ── LIVE TICKER CARD — pinned to the matching bubble on the map ── */}
      <AnimatePresence mode="wait">
        {tickerJob && (
          <motion.div
            key={tickerJob.id}
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.95 }}
            transition={{ duration: 0.45, ease: [0.34, 1.56, 0.64, 1] }}
            className="hidden sm:block hero-live-card pointer-events-auto absolute z-30"
            style={
              tickerPin
                ? {
                    left: tickerPin.x,
                    top: tickerPin.y,
                    transform: `translate(-50%, calc(-100% - ${(tickerPin.r || 8) + 14}px))`,
                  }
                : { left: 24, bottom: 110 }
            }
          >
            <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-white/60 shadow-2xl shadow-indigo-500/15 p-4 w-[260px]">
              <div className="flex items-center gap-2 mb-1.5">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <p className="text-[10px] font-black uppercase tracking-[0.25em] text-emerald-700">
                  Live · Just in
                </p>
              </div>
              <p className="text-sm font-bold text-gray-900 line-clamp-1">
                {titleCase(tickerJob.title) || "New role"}
              </p>
              <p className="mt-0.5 text-xs text-gray-500 line-clamp-1">
                {tickerJob.companyName || "Company"} ·{" "}
                {tickerJob.locationName || "Remote"}
              </p>
              <p className="mt-1 text-[10px] font-semibold text-gray-400">
                {relativeTime(tickerJob.sourceUpdatedTs)}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="relative h-full w-full mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-20 pb-12 sm:pb-10 flex flex-col gap-4">

        {/* ── TOP ROW: greeting (L) + alert health (R) ─────── */}
        <div className="flex items-start justify-between gap-3 sm:gap-4">
          <motion.div
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5 }}
            className="pointer-events-auto rounded-2xl bg-white/70 backdrop-blur-xl border border-white/60 shadow-xl shadow-indigo-500/5 px-4 sm:px-5 py-2.5 sm:py-3 max-w-full sm:max-w-sm flex-1 sm:flex-initial"
          >
            <p className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.2em] sm:tracking-[0.25em] text-indigo-600">
              Dashboard · {now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </p>
            <h2 className="mt-0.5 text-base sm:text-xl font-bold tracking-tight text-gray-900">
              {greeting},{" "}
              <span className="bg-gradient-to-r from-indigo-600 to-violet-600 bg-clip-text text-transparent">
                {firstName}
              </span>{" "}
              <span className="inline-block animate-wave origin-[70%_70%]">👋</span>
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 sm:gap-2 text-[10px] sm:text-[11px] font-semibold">
              <span className="rounded-full bg-indigo-50 text-indigo-700 px-2 py-0.5">
                <Ticker value={stats.today} /> today
              </span>
              <span className="rounded-full bg-violet-50 text-violet-700 px-2 py-0.5">
                <Ticker value={stats.tracked} /> tracked
              </span>
              <span className="rounded-full bg-emerald-50 text-emerald-700 px-2 py-0.5">
                Last alert {stats.lastTs ? relativeTime(stats.lastTs) : "N/A"}
              </span>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="hidden md:block pointer-events-auto rounded-2xl bg-white/70 backdrop-blur-xl border border-white/60 shadow-xl shadow-indigo-500/5 px-4 py-3"
          >
            <p className="text-[10px] font-black uppercase tracking-[0.25em] text-gray-400 mb-1.5">
              Alert health
            </p>
            <div className="flex items-center gap-2 text-xs font-semibold">
              <HealthChip ok={pushOn} label={pushOn ? "Push notifications on" : "Push notifications off"} />
            </div>
            {!pushOn && (
              <Link
                href="/profile"
                className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-700"
              >
                Turn on push →
              </Link>
            )}
          </motion.div>
        </div>

        {/* ── MIDDLE FLEX SPACE (kept for vertical layout) ───── */}
        <div className="flex-1" />

        {/* ── BOTTOM ROW ───────────────────────────────────── */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 sm:gap-4">
          {/* LEFT cluster: onboarding pill when the user has nothing yet */}
          <div className="flex flex-col items-start gap-2 w-full sm:max-w-[300px] order-2 sm:order-1">
            {isEmpty && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.3 }}
                className="pointer-events-auto rounded-full bg-white/80 backdrop-blur-xl border border-indigo-100 shadow-lg px-4 py-2 text-xs font-bold text-indigo-700 flex items-center gap-2"
              >
                <span>👋</span>
                <Link href="/feeds" className="hover:text-indigo-900">
                  Add your first company in 30 seconds →
                </Link>
              </motion.div>
            )}
          </div>

          {/* Right cluster: legend + FAB */}
          <div className="flex items-center sm:items-end justify-end gap-3 order-1 sm:order-2">
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.4 }}
              className="hidden sm:flex pointer-events-auto rounded-full bg-white/70 backdrop-blur-xl border border-white/60 shadow-md px-3 py-1.5 text-[10px] font-semibold text-gray-600 items-center gap-3"
            >
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" /> 25+
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-indigo-500" /> 50+
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" /> 100+
              </span>
              <span className="flex items-center gap-1">
                <span className="h-3 w-3 rounded-full bg-indigo-500" /> 200+
              </span>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4, delay: 0.5, type: "spring" }}
              className="pointer-events-auto"
            >
              <Link
                href="/feeds"
                className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-indigo-500/30 hover:bg-indigo-700 hover:shadow-xl hover:shadow-indigo-500/40"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                </svg>
                Add Company
              </Link>
            </motion.div>
          </div>
        </div>

        {/* ── Live counter strip (very bottom, subtle) ─────── */}
        <div className="absolute left-0 right-0 bottom-3 flex justify-center pointer-events-none">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.6 }}
            className="rounded-full bg-white/40 backdrop-blur-md border border-white/40 px-4 py-1 text-[10px] font-semibold text-gray-500 tracking-wide"
          >
            <span className="text-emerald-600">●</span> Right now monitoring{" "}
            <span className="text-gray-900 font-bold">
              <Ticker value={live.companies} />
            </span>{" "}
            companies with open roles ·{" "}
            <span className="text-gray-900 font-bold">
              <Ticker value={live.jobs} />
            </span>{" "}
            open postings
          </motion.div>
        </div>
      </div>

      <style>{`
        @keyframes hero-wave {
          0%, 60%, 100% { transform: rotate(0deg); }
          10% { transform: rotate(14deg); }
          20% { transform: rotate(-8deg); }
          30% { transform: rotate(14deg); }
          40% { transform: rotate(-4deg); }
          50% { transform: rotate(10deg); }
        }
        .animate-wave { animation: hero-wave 2.4s ease-in-out infinite; display: inline-block; }

        /* Time-of-day tint overlays applied to the hero-overlays root */
        .hero-tint-morning::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(180deg, rgba(254,243,199,0.20) 0%, transparent 60%);
        }
        .hero-tint-day::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(180deg, rgba(219,234,254,0.18) 0%, transparent 60%);
        }
        .hero-tint-sunset::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(180deg, rgba(254,215,170,0.22) 0%, transparent 60%);
        }
        .hero-tint-night::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(180deg, rgba(199,210,254,0.18) 0%, transparent 60%);
        }

        @media (prefers-reduced-motion: reduce) {
          .animate-wave { animation: none; }
        }
      `}</style>
    </div>
  );
}

function HealthChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md ${
        ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
      }`}
    >
      <span
        className={`inline-block h-1.5 w-1.5 rounded-full ${
          ok ? "bg-emerald-500" : "bg-rose-400"
        }`}
      />
      {label}
    </span>
  );
}
