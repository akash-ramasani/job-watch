"use client";

import { EmptyState, ListCard, Page, RowSkeleton, SectionCard, cardDividerCls, cn, eyebrowCls } from "../components/kit";
// (Not part of "../components/kit": see the note at the top of its index.ts.)
import { Reveal } from "../components/kit/Reveal";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, History } from "lucide-react";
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
    const detailsId = `sync-run-${r.id}`;

    // A plain row (not the kit's ListRow): its heading is the button that opens it, and the details open under it.
    // The row carries the card's hairline colour, which the list's divide-y draws in. A button holds only phrasing
    // content, so the heading's lines are spans.
    return (
      <li key={r.id} className={cardDividerCls}>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={detailsId}
          onClick={() => setOpenId(isOpen ? null : r.id)}
          className="flex w-full items-center justify-between gap-4 px-4 py-4 text-left transition-colors duration-120 ease-out hover:bg-gray-900/[0.02] focus-visible:bg-gray-900/[0.03] focus-visible:outline-none sm:px-8"
        >
          <span className="block min-w-0 flex-1">
            <span className={cn(eyebrowCls, "flex flex-wrap items-center gap-x-2 gap-y-1")}>
              <span className={isManual ? "text-gray-900" : undefined}>{isManual ? "Manual Run" : "Scheduled Sync"}</span>
              <span aria-hidden className="text-gray-900/20">|</span>
              <span className={hasError ? "text-red-600" : "text-emerald-700"}>{hasError ? "Failed" : "OK"}</span>
              <span aria-hidden className="text-gray-900/20">|</span>
              <span>
                Jobs Added <span className="text-gray-900">{written.toLocaleString()}</span>
              </span>
            </span>

            <span className="mt-1.5 block text-base/6 font-medium text-gray-900">Executed {fmtSince(r.ranAt)}</span>

            <span className="mt-0.5 block text-xs/5 text-gray-500">
              Ran At: <span className="text-gray-700">{fmtDateTimeFull(r.ranAt)}</span>
            </span>
          </span>

          <span
            aria-hidden
            className={cn(
              "flex size-7 shrink-0 items-center justify-center transition-[color,rotate] duration-200 ease-out",
              isOpen ? "rotate-180 text-gray-900" : "text-gray-400",
            )}
          >
            <ChevronDown className="size-5" />
          </span>
        </button>

        <AnimatePresence>
          {isOpen && (
            <motion.div
              id={detailsId}
              // Fades in and settles 4px (transform and opacity only: the height is not animated, so the page below moves
              // at once); leaves quicker than it came.
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0, transition: menuIn }}
              exit={{ opacity: 0, transition: menuOut }}
              className="overflow-hidden"
            >
              {/* The details are groups under the row's heading, divided by hairlines, never boxes (kit/tokens.ts). */}
              <div className="space-y-6 px-4 pb-6 sm:px-8">
                <dl className={cn("grid grid-cols-2 gap-x-6 gap-y-5 border-t pt-6 sm:grid-cols-4", cardDividerCls)}>
                  <Figure label="Duration">{fmtDuration(durationMs)}</Figure>
                  <Figure label="Boards checked">{scanned.toLocaleString()}</Figure>
                  <Figure label="Postings read">{fetched.toLocaleString()}</Figure>
                  <Figure label="Kept Recent">{keptRecent.toLocaleString()}</Figure>
                  <Figure label="Ran At (Precise)" className="col-span-2">{fmtDateTimeFull(r.ranAt)}</Figure>
                  <Figure label="Recent Cutoff" className="col-span-2">{recentCutoffIso ? fmtDateTimeFull(recentCutoffIso) : "N/A"}</Figure>
                </dl>

                {droppedHere.length > 0 && (
                  <div className={cn("border-t pt-6", cardDividerCls)}>
                    <p className={eyebrowCls}>Kept out</p>
                    <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm/6 text-gray-500">
                      {droppedHere.map((k) => (
                        <li key={k}>
                          {DROP_LABEL[k]} <span className="font-medium tabular-nums text-gray-900">{Number(r.dropped?.[k] || 0).toLocaleString()}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {hasError && (
                  <div className={cn("border-t pt-6", cardDividerCls)}>
                    <p className={eyebrowCls}>
                      <span className="text-red-700">Error</span>
                    </p>
                    <p className="mt-2 whitespace-pre-wrap break-all font-mono text-xs/5 text-red-700">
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
    <Page heading="Sync History" subheading="Detailed activity logs for your background ingestion tasks.">
      {/* ═══ ANALYTICS CHART ═══ */}
      {chartData.length > 1 && <JobsPerSyncChart data={chartData} />}

      <div className="space-y-6">
        {/* ═══ KEPT OUT OF THE FEED ═══ */}
        {dropWeek.days.length > 0 && (
          <Reveal index={0}>
            <SectionCard
              title={`Jobs kept out, last ${dropWeek.days.length} day${dropWeek.days.length === 1 ? "" : "s"}`}
              action={<p className="text-2xl/7 font-medium tabular-nums text-gray-900">{dropWeek.sum.toLocaleString()}</p>}
            >
              <ul className="-my-2 divide-y divide-gray-900/10">
                {DROP_ORDER.map((k) => (
                  <li key={k} className="flex items-center justify-between py-2 text-sm/6">
                    <span className="text-gray-500">{DROP_LABEL[k]}</span>
                    <span className="font-medium tabular-nums text-gray-900">{dropWeek.totals[k].toLocaleString()}</span>
                  </li>
                ))}
              </ul>
              <div className={cn("mt-6 border-t pt-4", cardDividerCls)}>
                <DropsChart
                  data={dropWeek.days.map((d) => ({ label: d.slice(5), ...Object.fromEntries(DROP_ORDER.map((k) => [k, Number(dropDays[d]?.[k] || 0)])) }))}
                  series={DROP_ORDER.map((k) => [k, DROP_LABEL[k]])}
                />
              </div>
            </SectionCard>
          </Reveal>
        )}

        {/* ═══ ACTIVITY LOG ═══ */}
        <Reveal index={1}>
          <ListCard
            title="Activity log"
            description="Showing the last 60 events."
            action={
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500">
                <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
                Live listening
              </span>
            }
            empty={
              !runsLoaded ? (
                <div role="status" aria-label="Loading sync history" className="divide-y divide-gray-900/10">
                  {Array.from({ length: 6 }, (_, i) => <RowSkeleton key={i} tile="size-10" right={1} className="px-4 py-4 sm:px-8" />)}
                </div>
              ) : (
                <EmptyState icon={<History />} title="No sync records found" description="Waiting for first execution..." />
              )
            }
          >
            {runsLoaded && runs.map((r) => renderRunItem(r))}
          </ListCard>
        </Reveal>
      </div>
    </Page>
  );
}

/** One figure of a run's details: its label above, the value under it. */
function Figure({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <dt className={eyebrowCls}>{label}</dt>
      <dd className="mt-1 text-sm/6 font-medium tabular-nums text-gray-900">{children}</dd>
    </div>
  );
}
