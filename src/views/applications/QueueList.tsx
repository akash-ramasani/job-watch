"use client";
/**
 * The Queue tab: the jobs auto-apply will apply to next, in the order it will start them.
 *
 * The queue is the one the extension last fetched (getAutoApplyQueue saves it to users/{uid}/syncState/autoQueue):
 * priority retries first, then jobs first seen in the last two hours, then the best match, then the newest. The
 * extension runs up to three quick applications at once (Greenhouse, Ashby, Lever…) and, beside them, two at a time
 * on Workday (never two on one company's site) and one at a time on Oracle and on Rippling, each in a lane of its
 * own, so a quick job never waits behind a slow one. An
 * Oracle site gets ten minutes between applications. The order here plays that out with each board's usual time
 * per application, so it is the real order and the times are estimates.
 *
 * A job the extension already tried and stopped on is not about to start, whatever the queue says: the extension
 * writes those to users/{uid}/syncState/autoStops (extension/background.js reportStops) and each is listed here
 * with what it waits on, after the jobs that will start. (Washington State University, 2026-12-28: "In about 4 min"
 * for hours, while the job waited on a lapsed Gmail sign-in that nothing on the page named.)
 */
import { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../../firestore";
import type { ApplicationRow } from "../../types/jobs";
import { Badge, EmptyState, eyebrowCls, cn } from "../../components/kit";
import { BOARD_NAME } from "./shared";

export interface QueueItem {
  jobId: string; source: string; title: string; companyName: string; locationName?: string; applyUrl?: string;
  score: number; postedAt?: number; fresh?: boolean; priority?: boolean; retry?: boolean; backlog?: boolean;
}
interface QueueDoc { at?: string; count?: number; items?: QueueItem[] }
/** One job the extension stopped on: what it waits for (reportStops in extension/background.js). */
export interface QueueStop { jobId: string; status?: string; wait?: "gmail" | "retry" | "person" | "stopped" | "closed" | "review"; note?: string; at?: number; tries?: number; retryAt?: number }
interface StopsDoc { at?: string; items?: QueueStop[] }
export interface QueueRow extends QueueItem { now?: boolean; startsInMin: number; since?: number; stop?: QueueStop }

// extension/background.js: AUTO_PARALLEL, SLOW_LANES, WORKDAY_MAX_PARALLEL and ORACLE_SITE_GAP_MS.
const SLOTS = 3;
const ONE_AT_A_TIME = new Set(["workday", "rippling", "oracle"]);
// How many run at once in a lane of its own (one, unless said here). Workday: two, on different sites.
const LANE_SLOTS: Record<string, number> = { workday: 2 };
const ORACLE_SITE_GAP_MIN = 10;
const laneOf = (source: string) => (ONE_AT_A_TIME.has(source) ? source : "fast");
const siteOf = (url?: string) => { try { return new URL(String(url)).hostname; } catch { return ""; } };
// Minutes per application, as measured (2026-12-11: Greenhouse 54 s, Ashby 50 s, Workday 228 s; Oracle's test runs).
const MINUTES: Record<string, number> = { greenhouse: 1, ashby: 1, lever: 1.5, rippling: 1.5, workday: 4, oracle: 4 };
const minutesOf = (source: string) => MINUTES[source] ?? 1.5;
const IN_FLIGHT_MS = 25 * 60 * 1000;

/** The queue the extension last fetched, live. null while it loads. */
export function useAutoQueue(uid: string | undefined): QueueDoc | null {
  const [q, setQ] = useState<QueueDoc | null>(null);
  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(doc(db, "users", uid, "syncState", "autoQueue"), (snap) => setQ((snap.data() as QueueDoc) || {}), () => setQ({}));
  }, [uid]);
  return q;
}

/** What the extension stopped on, by job id, live. Empty until an extension that reports it (1.12.193) has run. */
export function useAutoStops(uid: string | undefined): Map<string, QueueStop> {
  const [d, setD] = useState<StopsDoc>({});
  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(doc(db, "users", uid, "syncState", "autoStops"), (snap) => setD((snap.data() as StopsDoc) || {}), () => setD({}));
  }, [uid]);
  return useMemo(() => new Map((Array.isArray(d.items) ? d.items : []).filter((s) => s && s.jobId).map((s) => [String(s.jobId), s])), [d]);
}

/** Whether a stop still holds its job back at `nowMs` (a retry whose time has come does not). */
const holds = (s: QueueStop | undefined, nowMs: number): s is QueueStop => !!s && !(s.wait === "retry" && (s.retryAt || 0) <= nowMs);

const ms = (v: unknown): number => {
  if (!v) return 0;
  if (typeof v === "string") return Date.parse(v) || 0;
  if (typeof v === "object" && v && "toDate" in v) return (v as { toDate: () => Date }).toDate().getTime();
  return 0;
};

/**
 * The applications under way now, then the queue in the order the runner will start it. A job already submitted or
 * dismissed since the queue was saved is left out.
 */
export function orderQueue(q: QueueDoc | null, rows: ApplicationRow[] | null, stops: Map<string, QueueStop> = new Map(), nowMs = Date.now()): QueueRow[] {
  if (!q?.items?.length && !rows?.length) return [];
  const byJob = new Map<string, ApplicationRow>();
  for (const r of rows || []) if (r.jobId) byJob.set(String(r.jobId), r);
  const running: QueueRow[] = [];
  for (const r of rows || []) {
    const started = ms(r.lastStartedAt) || ms(r.startedAt);
    if (r.status !== "in_progress" || !started || nowMs - started > IN_FLIGHT_MS) continue;
    running.push({ jobId: String(r.jobId || r.id), source: String(r.source || "").replace("ashbyhq", "ashby"), title: r.jobTitle || "", companyName: r.companyName || "", applyUrl: r.jobUrl || undefined, score: -1, now: true, startsInMin: 0, since: started });
  }
  const runningIds = new Set(running.map((r) => r.jobId));
  const queued = (q?.items || []).filter((j) => {
    if (runningIds.has(j.jobId)) return false;
    const a = byJob.get(j.jobId);
    return !(a && (a.status === "submitted" || a.status === "dismissed"));
  });
  // Stopped by the extension: listed last with what each waits on; they take no slot in the play-out below.
  const pending = queued.filter((j) => !holds(stops.get(j.jobId), nowMs));
  const held: QueueRow[] = queued.filter((j) => holds(stops.get(j.jobId), nowMs)).map((j) => ({ ...j, startsInMin: -1, stop: stops.get(j.jobId) }));
  // Play the runner out: a free slot or lane takes the first job in queue order that can start.
  const busy = running.map((r) => ({ lane: laneOf(r.source), site: siteOf(r.applyUrl), endsAt: Math.max(0.5, minutesOf(r.source) - (nowMs - (r.since || nowMs)) / 60000) }));
  const oracleFreeAt = new Map<string, number>(); // site -> minute its next application may start
  const free = (j: QueueItem, t: number) => {
    const lane = laneOf(j.source);
    const inLane = busy.filter((b) => b.lane === lane);
    if (inLane.length >= (lane === "fast" ? SLOTS : LANE_SLOTS[lane] ?? 1)) return false;
    // Workday: one application per company's site at a time.
    if (lane === "workday" && siteOf(j.applyUrl) && inLane.some((b) => b.site === siteOf(j.applyUrl))) return false;
    return j.source !== "oracle" || (oracleFreeAt.get(siteOf(j.applyUrl)) ?? 0) <= t;
  };
  const left = [...pending];
  const out: QueueRow[] = [];
  let t = 0;
  for (let guard = 0; left.length && guard < 5000; guard++) {
    for (let i = 0; i < busy.length; i++) if (busy[i].endsAt <= t) busy.splice(i--, 1);
    for (;;) {
      const k = left.findIndex((j) => free(j, t));
      if (k < 0) break;
      const [j] = left.splice(k, 1);
      out.push({ ...j, startsInMin: t });
      const ends = t + minutesOf(j.source);
      busy.push({ lane: laneOf(j.source), site: siteOf(j.applyUrl), endsAt: ends });
      if (j.source === "oracle") oracleFreeAt.set(siteOf(j.applyUrl), ends + ORACLE_SITE_GAP_MIN);
    }
    if (!left.length) break;
    const next = Math.min(...busy.map((b) => b.endsAt).filter((e) => e > t), ...[...oracleFreeAt.values()].filter((e) => e > t));
    if (!Number.isFinite(next)) break;
    t = next;
  }
  return [...running, ...out, ...held];
}

const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
/** A stopped job's badge and the line under it: what it waits on, in the person's terms. */
export function stopLabel(s: QueueStop): { badge: string; line: string } {
  const note = String(s.note || "").trim();
  if (s.wait === "gmail") return { badge: "Waiting for Gmail", line: "Gmail's sign-in in the JobWatch extension has lapsed, so the email this site sends cannot be read. Open the extension and press Reconnect under Gmail; this starts by itself after." };
  if (s.wait === "retry") return { badge: s.retryAt ? `Tries again at ${clock(s.retryAt)}` : "Tries again soon", line: note };
  if (s.wait === "person") return { badge: "Needs you", line: note };
  if (s.wait === "closed") return { badge: "Posting closed", line: note };
  if (s.wait === "review") return { badge: "Filled, on Review", line: note };
  return { badge: `Stopped after ${s.tries || 3} tries`, line: note };
}

const startsLabel = (r: QueueRow): string => {
  if (r.stop) return stopLabel(r.stop).badge;
  if (r.now) return "Applying now";
  const m = Math.round(r.startsInMin);
  if (m < 1) return "Next";
  if (m < 60) return `In about ${m} min`;
  const h = Math.floor(m / 60), mm = m % 60;
  return `In about ${h} h${mm ? ` ${mm} min` : ""}`;
};

export function QueueList({ rows, savedAt, needle }: { rows: QueueRow[]; savedAt?: string; needle: string }) {
  const shown = useMemo(() => (needle ? rows.filter((r) => `${r.companyName} ${r.title}`.toLowerCase().includes(needle)) : rows), [rows, needle]);
  const at = savedAt ? new Date(savedAt) : null;
  let n = 0;
  return (
    <>
      <div className="px-6 pt-4 text-sm text-gray-500">
        In the order auto-apply will start them: up to three quick ones at once (Greenhouse, Ashby, Lever), and beside them two at a time on Workday (different companies) and one at a time on Oracle and Rippling. Times are estimates. A job that auto-apply already tried is listed last, with what it is waiting for.
        {at && !Number.isNaN(at.getTime()) && <> Queue as the extension last fetched it, {at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.</>}
      </div>
      {shown.length === 0 ? (
        <EmptyState
          spacious
          title="Nothing in the queue"
          description={needle ? "No queued job matches your search." : "A new matching job joins the queue within a minute of being scored."}
        />
      ) : (
        <ol className="mt-4 border-t border-gray-900/10">
          {shown.map((r) => {
            const pos = r.now ? null : ++n;
            return (
              <li key={`${r.now ? "now" : "q"}-${r.jobId}`} className="border-b border-gray-900/10">
                <a href={r.applyUrl || undefined} target="_blank" rel="noopener noreferrer" className={cn("flex items-center gap-5 py-5 pl-6 pr-6", r.applyUrl ? "hover:bg-gray-900/[0.02]" : "pointer-events-none")}>
                  <span className="w-8 shrink-0 text-right font-mono text-sm text-gray-400">{pos ?? "•"}</span>
                  <div className="min-w-0 flex-1">
                    <p className={cn(eyebrowCls, "truncate")}>
                      {r.companyName || "Unknown company"}
                      {r.source && <span className="text-gray-400"> · {BOARD_NAME[r.source] || r.source}</span>}
                    </p>
                    <h3 className="mt-1 truncate text-base/6 font-medium text-gray-900">{r.title || "Untitled role"}</h3>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500">
                      <Badge tone={r.now ? "dark" : "neutral"}>{startsLabel(r)}</Badge>
                      {r.score >= 0 && <span>Match {r.score}</span>}
                      {r.retry && <span>Another try</span>}
                      {!r.retry && r.fresh && !r.stop && <span>New in the last two hours</span>}
                      {r.locationName && <span className="truncate">{r.locationName}</span>}
                    </div>
                    {r.stop && stopLabel(r.stop).line && <p className="mt-2 text-sm text-gray-600">{stopLabel(r.stop).line}</p>}
                  </div>
                </a>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
