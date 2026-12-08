"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import NumberFlow from "@number-flow/react";
import { collection, doc, getCountFromServer, onSnapshot, query, Timestamp, where } from "firebase/firestore";
import { db } from "../firebase";
import { ADMIN_UID } from "../lib/constants";
import { isRelatedJob, standingFor, useJobTypes } from "../lib/jobRelevance";
import { useDataCache } from "../contexts/DataCacheContext";
import { timestampMillis } from "../types/admin";
import type { AuthUser, JobScoreEntry, UserMeta } from "../types";
import type { MapClustersDoc, RecentJob, RecentJobsDoc } from "../types/landing";

// "JobWatch at work today", after the "Agents at work today" bar on ramp.com
// (measured 2026-12-06):
//
//   One row: a 10px uppercase label, then a strip of "LABEL: [value]" items
//   that drifts left at ~20px a second, faded out at both edges.
//   Each value sits in a 6px-padded chip on 5% black that darkens on hover;
//   digits roll when a number changes (NumberFlow, the library Ramp uses).
//
//   It is pinned to the bottom of the window while the page is above it.
//   Once its own place in the page scrolls fully into view it drops into that
//   place and scrolls away with the content.

const PX_PER_SECOND = 20;
const HAIRLINE = "border-[rgba(26,25,25,0.1)]";
const POLL_MS = 60_000;

interface Stat {
  key: string;
  label: string;
  value: number;
  /** "+" when the number is a floor (the source list does not reach back to midnight). */
  suffix?: string;
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** The numbers, all live: snapshots where a document already carries them, a server count every minute otherwise. */
function useWorkStats(user: AuthUser | null | undefined, userMeta: UserMeta | null | undefined): Stat[] {
  const uid = user?.uid;
  const [day, setDay] = useState(() => startOfToday().getTime());
  const [counts, setCounts] = useState({ jobsToday: 0, appliedToday: 0, appliedTotal: 0 });
  const [openPostings, setOpenPostings] = useState(0);
  const [cities, setCities] = useState<{ name: string; count: number }[]>([]);
  const [companies, setCompanies] = useState(0);
  const [recent, setRecent] = useState<RecentJob[]>([]);
  const [scores, setScores] = useState<Record<string, JobScoreEntry>>({});
  const jobTypes = useJobTypes(uid);
  const { getCompanyStats } = useDataCache();

  // Counts: jobs first seen today (the shared corpus), and this person's applications.
  useEffect(() => {
    if (!uid) return undefined;
    let alive = true;
    const run = async () => {
      const midnight = startOfToday();
      if (midnight.getTime() !== day) setDay(midnight.getTime());
      const since = Timestamp.fromDate(midnight);
      const apps = collection(db, "users", uid, "applications");
      const [jobsToday, appliedToday, appliedTotal] = await Promise.all([
        getCountFromServer(query(collection(db, "users", ADMIN_UID, "jobs"), where("firstSeenAt", ">=", since))).then((s) => s.data().count).catch(() => null),
        // submittedAt is stored as text (an ISO time), so it is compared with text: against a Timestamp nothing
        // matched and "Applications sent" stayed at 0 (2026-12-07).
        getCountFromServer(query(apps, where("submittedAt", ">=", midnight.toISOString()))).then((s) => s.data().count).catch(() => null),
        getCountFromServer(query(apps, where("status", "==", "submitted"))).then((s) => s.data().count).catch(() => null),
      ]);
      if (!alive) return;
      setCounts((c) => ({
        jobsToday: jobsToday ?? c.jobsToday,
        appliedToday: appliedToday ?? c.appliedToday,
        appliedTotal: appliedTotal ?? c.appliedTotal,
      }));
    };
    run();
    const id = setInterval(() => { if (document.visibilityState === "visible") run(); }, POLL_MS);
    return () => { alive = false; clearInterval(id); };
  }, [uid, day]);

  // Open postings: the map's rollup, which the sync updates as jobs arrive.
  useEffect(() => onSnapshot(
    doc(db, "users", ADMIN_UID, "aggregations", "mapClusters"),
    (snap) => {
      const d = snap.data() as MapClustersDoc | undefined;
      setOpenPostings(Number(d?.totalJobs) || 0);
      setCities(Object.entries(d?.clusters || {})
        .map(([key, c]) => ({ name: key.replace("|", ", "), count: Number(c?.count) || 0 }))
        .filter((c) => c.count > 0)
        .sort((a, b) => b.count - a.count));
    },
    () => {},
  ), []);

  useEffect(() => {
    if (!uid) return undefined;
    let alive = true;
    getCompanyStats().then((s) => { if (alive) setCompanies(Number(s?.totalCompanies) || 0); }).catch(() => {});
    return () => { alive = false; };
  }, [uid, getCompanyStats]);

  // Matches today: new jobs related to this person (same rule as the Jobs page),
  // from the shared list of the newest 500.
  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(
      doc(db, "users", ADMIN_UID, "aggregations", "recentJobs"),
      (snap) => {
        const jobs = (snap.data() as RecentJobsDoc | undefined)?.jobs;
        setRecent(Array.isArray(jobs) ? (jobs as RecentJob[]) : []);
      },
      () => {},
    );
  }, [uid]);
  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(
      doc(db, "users", uid, "aggregations", "myJobScores"),
      (snap) => setScores((snap.data() as { scores?: Record<string, JobScoreEntry> } | undefined)?.scores || {}),
      () => setScores({}),
    );
  }, [uid]);

  const matches = useMemo(() => {
    if (jobTypes === null) return { value: 0, floor: false };
    const seen = (j: RecentJob) => timestampMillis((j as { firstSeenAt?: unknown }).firstSeenAt) ?? 0;
    const sponsor = standingFor(userMeta);
    const value = recent.filter((j) => seen(j) >= day && isRelatedJob(j, scores[j.id], jobTypes, { needsSponsorship: sponsor })).length;
    // The list holds the newest 500. If its oldest job is from today, there may be more.
    const oldest = recent.length ? Math.min(...recent.map(seen)) : 0;
    return { value, floor: recent.length > 0 && oldest >= day };
  }, [recent, scores, jobTypes, userMeta, day]);

  // Signed out, only the map's rollup is readable (firestore.rules): open
  // postings, how many cities have them, and the busiest cities.
  if (!uid) {
    return [
      { key: "open", label: "Open postings", value: openPostings },
      { key: "cities", label: "Cities hiring", value: cities.length },
      ...cities.slice(0, 8).map((c) => ({ key: `city-${c.name}`, label: c.name, value: c.count })),
    ];
  }

  return [
    { key: "jobs", label: "Jobs found", value: counts.jobsToday },
    { key: "matches", label: "Matched to you", value: matches.value, suffix: matches.floor ? "+" : undefined },
    { key: "applied", label: "Applications sent", value: counts.appliedToday },
    { key: "open", label: "Open postings", value: openPostings },
    { key: "companies", label: "Companies monitored", value: companies },
    { key: "total", label: "Applied all time", value: counts.appliedTotal },
  ];
}

function TickerItem({ stat }: { stat: Stat }) {
  return (
    <div className={`group flex shrink-0 items-center gap-2 border-r ${HAIRLINE} px-3`}>
      <span className="text-[10px] leading-none tracking-[0.18px] uppercase text-[rgba(26,25,25,0.55)] whitespace-nowrap">{stat.label}:</span>
      {/* 19px tall, as ramp.com's chip (measured 2026-12-07): its 10px text is trimmed to 7px plus 6px above and
          below. NumberFlow sets a full line box, which made ours 26px and the row 42px against Ramp's 38px. */}
      <span className="inline-flex h-[19px] items-center overflow-hidden rounded-md bg-[rgba(26,25,25,0.05)] px-1.5 text-[10px] leading-none tracking-[0.18px] uppercase tabular-nums text-[#1a1919] transition-colors duration-300 group-hover:bg-[rgba(26,25,25,0.1)]">
        <NumberFlow value={stat.value} suffix={stat.suffix} className="tabular-nums leading-none" />
      </span>
    </div>
  );
}

/** The drifting strip: one set measured, enough copies to cover the track, moved by rAF and wrapped at one set's width. */
function Marquee({ stats }: { stats: Stat[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const setRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const [copies, setCopies] = useState(2);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduced(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useLayoutEffect(() => {
    const track = trackRef.current;
    const set = setRef.current;
    if (!track || !set) return undefined;
    const measure = () => {
      const w = set.offsetWidth || 1;
      setCopies(Math.max(2, Math.ceil(track.offsetWidth / w) + 1));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    ro.observe(set);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const row = rowRef.current;
    const set = setRef.current;
    if (!row || !set) return undefined;
    if (reduced) { row.style.transform = "translateX(0px)"; return undefined; }
    let x = 0;
    let last = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); // a background tab does not jump on return
      last = now;
      const w = set.offsetWidth || 1;
      x -= PX_PER_SECOND * dt;
      if (x <= -w) x += w;
      row.style.transform = `translateX(${x}px)`;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [reduced]);

  return (
    // Faded at both edges (Ramp: 79px, opaque from 71%), as a mask rather than a white
    // overlay so it reads right on the tinted page once the bar settles into it.
    <div
      ref={trackRef}
      className={`relative isolate min-w-0 w-full flex-1 [mask-image:linear-gradient(to_right,transparent_0,black_56px,black_calc(100%-56px),transparent_100%)] ${reduced ? "overflow-x-auto" : "overflow-x-clip"}`}
    >
      <div ref={rowRef} className="relative z-0 flex w-max items-center will-change-transform">
        {Array.from({ length: reduced ? 1 : copies }).map((_, i) => (
          <div key={i} ref={i === 0 ? setRef : undefined} role={i === 0 ? "list" : undefined} aria-hidden={i > 0 || undefined} className="flex shrink-0 items-center">
            {stats.map((s) => (
              <div key={s.key} role={i === 0 ? "listitem" : undefined}>
                <TickerItem stat={s} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Seven dots in a hexagon around a centre one. */
function ClusterIcon() {
  const dots: [number, number][] = [[8, 8], [8, 2.2], [8, 13.8], [3, 5.1], [13, 5.1], [3, 10.9], [13, 10.9]];
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="inline-block size-3.5">
      {dots.map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r="1.5" fill="currentColor" />)}
    </svg>
  );
}

export default function AtWorkTicker({ user, userMeta }: { user?: AuthUser | null; userMeta?: UserMeta | null }) {
  const stats = useWorkStats(user, userMeta);
  const slotRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const [height, setHeight] = useState(38);

  // The row's height keeps the slot the same size pinned or not, so nothing jumps.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return undefined;
    const ro = new ResizeObserver(() => setHeight(row.offsetHeight));
    ro.observe(row);
    return () => ro.disconnect();
  }, []);

  // Pinned until the slot is wholly inside the window.
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const slot = slotRef.current;
      if (!slot) return;
      const r = slot.getBoundingClientRect();
      setPinned(r.bottom > window.innerHeight);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(check); };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // Fixed things in the corner (the assistant button) sit above the bar while it is pinned.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--bottom-bar-h", pinned ? `${height + 1}px` : "0px");
    return () => { root.style.removeProperty("--bottom-bar-h"); };
  }, [pinned, height]);

  const row = (
    <div ref={rowRef} className="relative flex w-full cursor-default flex-col items-stretch gap-2 py-2 font-ramp text-[#1a1919] lg:flex-row lg:items-center lg:gap-0">
      <div className={`relative z-10 shrink-0 self-center lg:self-auto lg:border-r ${HAIRLINE} lg:pr-3`}>
        <span className="flex items-center gap-2 text-[10px] leading-[22px] tracking-[0.18px] uppercase">
          <ClusterIcon /> JobWatch at work today:
        </span>
      </div>
      <Marquee stats={stats} />
    </div>
  );

  return (
    <section aria-label="JobWatch at work today" ref={slotRef} className="relative mb-8" style={{ height }}>
      {/* One tree pinned or not, so the strip and the numbers keep running through the switch. */}
      <div className={pinned ? `fixed inset-x-0 bottom-0 z-40 border-t ${HAIRLINE} bg-white` : "relative"}>
        <div className={pinned ? "ramp-container" : undefined}>{row}</div>
      </div>
    </section>
  );
}
