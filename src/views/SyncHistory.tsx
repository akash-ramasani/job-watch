"use client";

import { RowSkeleton } from "../components/kit";
import { useEffect, useMemo, useState } from "react";
import { db } from "../firestore";
import { collection, query, orderBy, limit, onSnapshot, doc } from "firebase/firestore";
import { AnimatePresence, motion } from "framer-motion";
import { menuIn, menuOut } from "../lib/motion";
import { ADMIN_UID } from "../lib/constants";
import type { AuthUser, DropReason, SyncRun, FirestoreDate } from "../types";
import { hasToDate, type SyncChartPoint } from "../types/admin";
import dynamic from "next/dynamic";

// The charts (and the chart library) load after the page.
const JobsPerSyncChart = dynamic(() => import("./history/Charts").then((m) => m.JobsPerSyncChart), { ssr: false, loading: () => <div className="h-[460px] rounded-3xl bg-[#1a1919]" aria-hidden /> });
const DropsChart = dynamic(() => import("./history/Charts").then((m) => m.DropsChart), { ssr: false, loading: () => <div className="h-[160px]" aria-hidden /> });

/** The Date of a Firestore Timestamp or a Date; null for anything else. */
function asDate(tsOrDate: FirestoreDate | null | undefined): Date | null {
  return hasToDate(tsOrDate) ? tsOrDate.toDate() : tsOrDate instanceof Date ? tsOrDate : null;
}

function fmtDateTimeFull(tsOrDate: FirestoreDate | null | undefined): string {
  const d = asDate(tsOrDate);
  if (!d || Number.isNaN(d.getTime())) return "N/A";
  return d.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }) + " PT";
}

function fmtSince(tsOrDate: FirestoreDate | null | undefined): string {
  const d = asDate(tsOrDate);
  if (!d || Number.isNaN(d.getTime())) return "N/A";
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / (1000 * 60));
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (mins > 0) return `${mins}m ago`;
  return "just now";
}

function fmtDuration(ms: number): string {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "N/A";
  if (n < 1000) return `${Math.round(n)}ms`;
  const s = n / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s - m * 60);
  return `${m}m ${String(rem).padStart(2, "0")}s`;
}


// Why jobs were kept out of the feed, in the order shown.
const DROP_LABEL: Record<DropReason, string> = {
  abroadLocation: "Location abroad",
  abroadBoard: "Board says abroad",
  abroadDescription: "Description says abroad",
  notUs: "No US location",
  old: "Older than the cutoff",
  purged: "Removed by the nightly re-check",
};
const DROP_ORDER = Object.keys(DROP_LABEL) as DropReason[];

export default function SyncHistory({ user }: { user: AuthUser }) {
  const [runs, setRuns] = useState<SyncRun[]>([]);
  const [runsLoaded, setRunsLoaded] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [dropDays, setDropDays] = useState<Record<string, Partial<Record<DropReason, number>>>>({});

  // Daily counts of jobs kept out of the feed (users/{admin}/syncState/drops, written by the sync and the 3 AM re-check).
  useEffect(() => {
    if (!user?.uid) return;
    return onSnapshot(doc(db, "users", ADMIN_UID, "syncState", "drops"), (d) => setDropDays((d.data()?.days as Record<string, Partial<Record<DropReason, number>>>) || {}), () => setDropDays({}));
  }, [user?.uid]);

  const dropWeek = useMemo(() => {
    const days = Object.keys(dropDays).sort().slice(-7);
    const totals = Object.fromEntries(DROP_ORDER.map((k) => [k, 0])) as Record<DropReason, number>;
    for (const d of days) for (const k of DROP_ORDER) totals[k] += Number(dropDays[d]?.[k] || 0);
    return { days, totals, sum: DROP_ORDER.reduce((n, k) => n + totals[k], 0) };
  }, [dropDays]);

  useEffect(() => {
    if (!user?.uid) return;
    const ref = collection(db, "users", ADMIN_UID, "syncRuns");
    const q = query(ref, orderBy("ranAt", "desc"), limit(60));
    return onSnapshot(q, (snap) => {
      setRuns(snap.docs.map((d): SyncRun => ({ id: d.id, ...d.data() })));
      setRunsLoaded(true);
    });
  }, [user?.uid]);

  /* ── Chart data ──────────────────────────────────────── */
  const chartData = useMemo<SyncChartPoint[]>(() => {
    return [...runs]
      .reverse()
      .flatMap((r) => {
        if (!hasToDate(r.ranAt)) return [];
        const d = r.ranAt.toDate();
        const label = d.toLocaleString("en-US", {
          timeZone: "America/Los_Angeles",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        return [{
          label,
          written: Number(r.jobsWritten ?? r.updated ?? 0),
          scanned: Number(r.scanned ?? 0),
          fetched: Number(r.jobsFetched ?? 0),
        }];
      });
  }, [runs]);


  const renderRunItem = (r: SyncRun) => {
    const isOpen = openId === r.id;

    const isManual = String(r.source || "").toLowerCase().match(/manual|runsyncnow|http/);
    const hasError = r.ok === false || Boolean(r.error);

    const scanned = Number(r.scanned ?? 0);
    const fetched = Number(r.jobsFetched ?? 0);
    const written = Number(r.jobsWritten ?? r.updated ?? 0);
    const keptRecent = Number(r.jobsKeptRecent ?? 0);
    const durationMs = Number(r.durationMs ?? 0);
    const recentCutoffIso = r.recentCutoffIso ? new Date(r.recentCutoffIso) : null;
    const droppedHere = DROP_ORDER.filter((k) => Number(r.dropped?.[k] || 0) > 0);

    return (
      <li
        key={r.id}
        className="group relative px-6 py-5 hover:bg-gray-50/80 transition-colors duration-120 ease-out border-l-4 border-transparent hover:border-neutral-900 cursor-pointer"
        onClick={() => setOpenId(isOpen ? null : r.id)}
      >

        <div className="absolute top-0 left-0 right-0 h-[1px] bg-amber-500 opacity-0 group-hover:opacity-100 transition-opacity" />

        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1.5">
              <span
                className={`text-[10px] font-black uppercase tracking-tight ${isManual ? "text-neutral-900" : "text-gray-400"
                  }`}
              >
                {isManual ? "Manual Run" : "Scheduled Sync"}
              </span>
              <span className="text-gray-300">|</span>
              <span className={`text-[10px] font-black uppercase ${hasError ? "text-red-500" : "text-emerald-500"}`}>
                {hasError ? "Failed" : "OK"}
              </span>

              <span className="text-gray-300">|</span>
              <span className="text-[10px] font-black uppercase text-gray-400 tracking-tight">
                Jobs Added{" "}
                <span className="text-gray-900">{written.toLocaleString()}</span>
              </span>
            </div>

            <h3 className="text-base font-bold text-gray-900 group-hover:text-neutral-900 transition-colors">
              Executed {fmtSince(r.ranAt)}
            </h3>

            <div className="mt-1 text-[11px] text-gray-400 font-medium">
              Ran At: <span className="text-gray-600 font-semibold">{fmtDateTimeFull(r.ranAt)}</span>
            </div>
          </div>

          <div className="flex items-center flex-shrink-0">
            <div
              className={`p-1.5 rounded-lg transition-[color,background-color,rotate] duration-200 ease-out ${isOpen ? "bg-neutral-100 text-neutral-900 rotate-180" : "text-gray-300"
                }`}
            >
              <svg className="size-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
              </svg>
            </div>
          </div>
        </div>

        <AnimatePresence>
          {isOpen && (
            <motion.div
              // Fades in and settles 4px (transform and opacity only: the height is not animated, so the page below moves
              // at once); leaves quicker than it came.
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0, transition: menuIn }}
              exit={{ opacity: 0, transition: menuOut }}
              className="overflow-hidden"
            >
              <div className="mt-5 pt-5 border-t border-gray-100 space-y-5">

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-gray-700 bg-gray-50/50 p-4 rounded-xl ring-1 ring-inset ring-gray-100">

                  <div>
                    <span className="text-gray-400 font-black uppercase text-[9px] tracking-widest mr-1.5">
                      Duration
                    </span>
                    <span className="font-bold">{fmtDuration(durationMs)}</span>
                  </div>

                  <span className="text-gray-300">•</span>

                  <div>
                    <span className="text-gray-400 font-black uppercase text-[9px] tracking-widest mr-1.5">
                      Boards checked
                    </span>
                    <span className="font-bold">{scanned.toLocaleString()}</span>
                  </div>

                  <span className="text-gray-300">•</span>

                  <div>
                    <span className="text-gray-400 font-black uppercase text-[9px] tracking-widest mr-1.5">
                      Postings read
                    </span>
                    <span className="font-bold">{fetched.toLocaleString()}</span>
                  </div>

                  <span className="text-gray-300">•</span>

                  <div>
                    <span className="text-gray-400 font-black uppercase text-[9px] tracking-widest mr-1.5">
                      Kept Recent
                    </span>
                    <span className="font-bold">{keptRecent.toLocaleString()}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-white p-4 rounded-xl ring-1 ring-inset ring-gray-200 shadow-sm">
                    <div className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">
                      Ran At (Precise)
                    </div>
                    <div className="text-sm font-bold text-gray-800">{fmtDateTimeFull(r.ranAt)}</div>
                  </div>

                  <div className="bg-white p-4 rounded-xl ring-1 ring-inset ring-gray-200 shadow-sm">
                    <div className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">
                      Recent Cutoff
                    </div>
                    <div className="text-sm font-bold text-gray-800">
                      {recentCutoffIso ? fmtDateTimeFull(recentCutoffIso) : "N/A"}
                    </div>
                  </div>
                </div>

                {droppedHere.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-gray-700 bg-gray-50/50 p-4 rounded-xl ring-1 ring-inset ring-gray-100">
                    <span className="text-gray-400 font-black uppercase text-[9px] tracking-widest">Kept out</span>
                    {droppedHere.map((k) => (
                      <span key={k}>
                        {DROP_LABEL[k]} <span className="font-bold">{Number(r.dropped?.[k] || 0).toLocaleString()}</span>
                      </span>
                    ))}
                  </div>
                )}

                {hasError && (
                  <div className="p-4 rounded-xl bg-red-50 border border-red-100">
                    <span className="text-[10px] font-black uppercase text-red-700 tracking-widest block mb-2">
                      Error
                    </span>
                    <p className="text-[11px] font-mono text-red-800 leading-relaxed break-all whitespace-pre-wrap">
                      {r.error || "Failure recorded. Check ingestion function logs for details."}
                    </p>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </li>
    );
  };

  return (
    <div className="page-wrapper">

      <div className="page-header">
        <h1>Sync History</h1>
        <p>Detailed activity logs for your background ingestion tasks.</p>
      </div>

      {/* ═══ ANALYTICS CHART ═══ */}
      {chartData.length > 1 && <JobsPerSyncChart data={chartData} />}

      {/* ═══ KEPT OUT OF THE FEED ═══ */}
      {dropWeek.days.length > 0 && (
        <div className="bg-white rounded-2xl ring-1 ring-gray-200 shadow-sm p-6">
          <h3 className="text-[10px] font-black uppercase tracking-widest text-gray-400">Jobs kept out, last {dropWeek.days.length} day{dropWeek.days.length === 1 ? "" : "s"}</h3>
          <p className="text-2xl font-bold text-gray-900 mt-1">{dropWeek.sum.toLocaleString()}</p>
          <ul className="mt-4 divide-y divide-gray-100">
            {DROP_ORDER.map((k) => (
              <li key={k} className="flex items-center justify-between py-2 text-sm">
                <span className="text-gray-600">{DROP_LABEL[k]}</span>
                <span className="font-semibold tabular-nums text-gray-900">{dropWeek.totals[k].toLocaleString()}</span>
              </li>
            ))}
          </ul>
          <DropsChart
            data={dropWeek.days.map((d) => ({ label: d.slice(5), ...Object.fromEntries(DROP_ORDER.map((k) => [k, Number(dropDays[d]?.[k] || 0)])) }))}
            series={DROP_ORDER.map((k) => [k, DROP_LABEL[k]])}
          />
        </div>
      )}

      <div className="bg-white shadow-sm ring-1 ring-gray-200 rounded-2xl overflow-hidden flex flex-col min-h-[500px]">

        <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/30 flex items-center justify-between">
          <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">Activity Log</h3>
          <div className="flex items-center gap-2">
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></div>
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Live Listening</span>
          </div>
        </div>

        {!runsLoaded ? (
          <div className="divide-y divide-gray-900/10">{Array.from({ length: 6 }, (_, i) => <RowSkeleton key={i} tile="size-10" right={1} />)}</div>
        ) : runs.length === 0 ? (
          <div className="flex-grow flex flex-col items-center justify-center py-32 text-center">
            <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">No sync records found</p>
            <p className="text-xs text-gray-300 mt-2">Waiting for first execution...</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">{runs.map((r) => renderRunItem(r))}</ul>
        )}

        <div className="bg-gray-50/50 py-8 border-t border-gray-100 flex items-center justify-center">
          <div className="flex flex-col items-center gap-1">
            <span className="text-[10px] font-black text-gray-300 uppercase tracking-[0.3em]">End of History</span>
            <span className="text-[9px] font-bold text-gray-300 uppercase tracking-widest">Showing last 60 events</span>
          </div>
        </div>
      </div>
    </div>
  );
}
