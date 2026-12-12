"use client";

// Applications — the ledger of every application form the extension touched.
// One row per form: what was filled, what still needs you, and whether it
// was submitted. Rows come from users/{uid}/applications (written by the
// recordApplication function); the only writes here are the manual
// resolutions: mark submitted, dismiss, reopen.
//
// Layout follows the Profile page: PageHeader, then cards on the one card
// surface. An opened row is a single column: when, the actions, and the form
// top to bottom with what still needs the person in red.
import React, { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { onSnapshot, doc, getDoc, updateDoc } from "firebase/firestore";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "framer-motion";
import { httpsCallable } from "firebase/functions";
import { ArrowUpRight, ChevronDown, Copy, Download, RotateCw } from "lucide-react";
import { ADMIN_UID } from "../lib/constants";
import { db } from "../firestore";
import { functions } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import type { AnswerLogEntry, AuthUser, FirestoreDate } from "../types";
import type { ApplicationRow, ApplicationStatus } from "../types/jobs";
import { ActionButton, Badge, JobRowSkeleton, PageHeader, SearchInput, cardSurfaceCls, cn, eyebrowCls } from "../components/kit";
import { useApplicationIndexState } from "../hooks/useApplicationIndex";
import { cachedRecord, readAhead, rememberRecord } from "../lib/liveStore";
import { BOARD_NAME, DAILY_FROM, type DayCount } from "./applications/shared";
import { QueueList, orderQueue, useAutoQueue } from "./applications/QueueList";

// The chart library is large: it is downloaded after the list is on the page. The placeholder is the chart's height,
// so the list below does not move when it arrives.
const SubmittedPerDay = dynamic(() => import("./applications/SubmittedPerDay"), {
  ssr: false,
  loading: () => <div className="h-[392px] rounded-2xl bg-white shadow-sm ring-1 ring-gray-200" aria-hidden />,
});
interface StatusStyle {
  label: string;
  tone: "positive" | "negative" | "neutral" | "dark";
}

type TabKey = "queue" | "attention" | "retrying" | "ready" | "submitted";

interface Tab {
  key: TabKey;
  label: string;
  match: (a: ApplicationRow) => boolean;
}

const STATUS: Record<ApplicationStatus, StatusStyle> = {
  needs_attention: { label: "Needs you", tone: "negative" },
  error: { label: "Fill failed", tone: "negative" },
  in_progress: { label: "In progress", tone: "neutral" },
  ready: { label: "Ready to submit", tone: "neutral" },
  submitted: { label: "Submitted", tone: "dark" },
  dismissed: { label: "Dismissed", tone: "neutral" },
};
// Marked for auto-apply to try again (the sweep, functions/lib/apply/sweep.cjs) and
// not started since: waiting in the queue, not waiting on the person. A retry
// that stops again, or that was not started within two days, is back under
// Needs attention (or Ready). Same rule as awaitingRetry in sweep.cjs.
/** The style for a stored status; undefined for a status this page does not know. */
const statusStyle = (status: string | undefined): StatusStyle | undefined => (STATUS as Record<string, StatusStyle | undefined>)[status ?? ""];
const RETRY_WAIT_MS = 2 * 24 * 60 * 60 * 1000;
const awaitingRetry = (a: ApplicationRow): boolean => {
  if (!a.retryRequested || a.status === "submitted" || a.status === "dismissed") return false;
  const asked = Date.parse(a.retryRequested) || 0;
  const started = Date.parse(toDate(a.lastStartedAt)?.toISOString() || "") || 0;
  return asked > started && Date.now() - asked < RETRY_WAIT_MS;
};
// A second try at a submitted form (the person's "#jwforce"), still open: the application stays under Submitted as
// it was sent, and the try is listed where a first try in that state would be, until it is submitted or dropped.
const againState = (a: ApplicationRow): string => (a.status === "submitted" ? String(a.againStatus || a.again?.status || "") : "");
const TABS: Tab[] = [
  { key: "attention", label: "Needs attention", match: (a) => (["needs_attention", "error", "in_progress"].includes(a.status ?? "") && !awaitingRetry(a)) || ["needs_attention", "error", "in_progress"].includes(againState(a)) },
  { key: "retrying", label: "Retrying", match: awaitingRetry },
  { key: "ready", label: "Ready", match: (a) => (a.status === "ready" && !awaitingRetry(a)) || againState(a) === "ready" },
  { key: "submitted", label: "Submitted", match: (a) => a.status === "submitted" },
];

/** A stored date as a Date: a Firestore Timestamp, or anything `new Date` reads. null when empty. */
function toDate(v: FirestoreDate | null | undefined): Date | null {
  if (!v) return null;
  if (typeof v === "object" && "toDate" in v) return v.toDate();
  return new Date(v);
}
const when = (a: ApplicationRow): Date => toDate(a.updatedAt) || toDate(a.submittedAt) || toDate(a.appliedAt) || toDate(a.startedAt) || new Date(0);
function fmt(v: FirestoreDate | null | undefined): string {
  const d = toDate(v);
  if (!d || Number.isNaN(d.getTime())) return "";
  // The year when it is not this year: a posting from Dec 11, 2025 read as "Dec 11" beside a Nov 18, 2026 submission
  // (Vercel, 2026-12-11).
  const otherYear = d.getFullYear() !== new Date().getFullYear();
  return d.toLocaleString("en-US", { month: "short", day: "numeric", ...(otherYear ? { year: "numeric" } : {}), hour: "numeric", minute: "2-digit" });
}
function fmtAgo(v: FirestoreDate | null | undefined): string {
  const d = toDate(v);
  if (!d || Number.isNaN(d.getTime())) return "N/A";
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (mins > 0) return `${mins}m ago`;
  return "just now";
}

/**
 * How soon after the posting went up the application went in: "4 min", "2h 10m", "3 days". Null when the board gives
 * only the day it was posted (Workday) or either time is missing.
 */
/** The day it was submitted, written out: "December 10, 2026". */
function fullDate(v: FirestoreDate | null | undefined): string | null {
  const d = toDate(v);
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

function submittedAfter(a: ApplicationRow, submitted: FirestoreDate | null | undefined): string | null {
  if (a.postedDayOnly) return null;
  const p = toDate(a.postedAt), d = toDate(submitted);
  if (!p || !d || Number.isNaN(p.getTime()) || Number.isNaN(d.getTime())) return null;
  const mins = Math.max(1, Math.ceil((d.getTime() - p.getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return mins % 60 ? `${hours}h ${mins % 60}m` : `${hours}h`;
  return `${Math.round(hours / 24)} days`;
}

/** When the job was posted: "Posted 3h ago"; Workday gives only the day, so as Workday says it ("Posted Today", "Posted 3 Days Ago"). */
function postedLabel(a: ApplicationRow): string {
  const d = toDate(a.postedAt);
  if (!d || Number.isNaN(d.getTime())) return "";
  if (!a.postedDayOnly) return `Posted ${fmtAgo(a.postedAt)}`;
  // The board's day (stored as UTC midnight) against today's date here.
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const now = new Date();
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - day) / 86400000);
  if (days <= 0) return "Posted Today";
  if (days === 1) return "Posted Yesterday";
  return days > 30 ? "Posted 30+ Days Ago" : `Posted ${days} Days Ago`;
}


// ── One application in the list ──────────────────────────────────────────────
// Drawn from its summary row; the whole record (`full`: the answers, what still needs the person, errors) is read
// only while the row is open. Memoised: a click that opens one row redraws that row and the one that closes, not
// the list (every click redrew all 4,010 rows of the Submitted tab: 784 ms, 2026-12-10).
interface AppRowProps {
  a: ApplicationRow;
  full: ApplicationRow | null;
  isOpen: boolean;
  showBadge: boolean;
  downloading: boolean;
  copying: boolean;
  onToggle: (id: string, isOpen: boolean) => void;
  onStatus: (a: ApplicationRow, status: ApplicationStatus) => void;
  onDownload: (a: ApplicationRow) => void;
  onCopy: (a: ApplicationRow) => void;
  /** Try this application again now (not offered while it already waits on a retry). */
  onRetry: (a: ApplicationRow) => void;
  retrying: boolean;
  /** This row shows the open second try of a submitted application (not the submission itself). */
  second: boolean;
}

/** How many things on the form still need the person: from the record when it is here, else the summary's count. */
const openCount = (a: ApplicationRow, full: ApplicationRow | null): number =>
  a.status === "submitted" ? 0 : full ? (Array.isArray(full.needsAttention) ? full.needsAttention.length : 0) : Number(a.needsCount) || 0;

const AppRow = memo(function AppRow({ a: row, full: whole, isOpen, showBadge, downloading, copying, retrying, second, onToggle, onStatus, onDownload, onCopy, onRetry }: AppRowProps) {
  // The second try, drawn as an application of its own: its state, its times, its answers and what it still needs.
  const try2 = second ? (whole?.again || null) : null;
  const a: ApplicationRow = second
    ? { ...row, status: (againState(row) || "in_progress") as ApplicationStatus, updatedAt: row.againFilledAt || row.againStartedAt || row.updatedAt, needsCount: row.againNeeds || 0, retryRequested: undefined }
    : row;
  const full: ApplicationRow | null = second
    ? (whole ? { ...whole, status: a.status, answersLog: try2?.answersLog, needsAttention: try2?.needsAttention || [], lastError: try2?.lastError, gateReasons: [] } : null)
    : whole;
  const st = statusStyle(a.status) || STATUS.in_progress;
  // The record once it has loaded (it has the form's link and answers); the summary until then.
  const rec = full || a;
  const open_ = openCount(a, full);
  const stamp = a.status === "submitted" ? (a.submittedAt || a.appliedAt) : a.updatedAt;
  const canResolve = a.status !== "submitted" && a.status !== "dismissed";
  // Retry: for an application that stopped and is not already waiting on its next try. Not for a second try at a
  // submitted form: sending another application is done by the person, on the form.
  const canRetry = canResolve && !second && !awaitingRetry(a);
  const items = isOpen && full ? formItems(full) : [];
  // What "Mark submitted" and "Drop this try" act on: for a second try, the submitted application itself.
  const target: ApplicationRow = second ? { ...row, again: whole?.again ?? row.again ?? null, __second: true } : rec;

  return (
    <div data-app={a.id} className={cn("transition-colors", isOpen ? "bg-gray-900/[0.02]" : "hover:bg-gray-900/[0.02]")}>
      {/* The row: its own button (opens it), Retry beside it (a button cannot hold another), and the arrow. */}
      <div className="flex items-center">
      <button type="button" onClick={() => onToggle(a.id, isOpen)} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-center py-5 pl-6 pr-4 text-left">
        <div className="min-w-0 flex-1">
          <p className={cn(eyebrowCls, "truncate")}>
            {a.companyName || a.org || "Unknown company"}
            {a.source && <span className="text-gray-400"> · {BOARD_NAME[String(a.source).toLowerCase()] || a.source}</span>}
          </p>
          <h3 className="mt-1 truncate text-base/6 font-medium text-gray-900">{a.jobTitle || "Untitled role"}</h3>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500">
            {showBadge && <Badge tone={st.tone}>{st.label}</Badge>}
            {a.status === "submitted" && fullDate(stamp) ? (
              <span>
                {fullDate(stamp)}
                {submittedAfter(a, a.firstSubmittedAt || stamp) && <><span aria-hidden className="px-1.5 text-gray-300">·</span>Submitted within {submittedAfter(a, a.firstSubmittedAt || stamp)} of posting</>}
                {a.firstSubmittedAt && fullDate(a.firstSubmittedAt) && <><span aria-hidden className="px-1.5 text-gray-300">·</span>Submitted again (first on {fullDate(a.firstSubmittedAt)})</>}
              </span>
            ) : (
              <>
                {postedLabel(a) && <span>{postedLabel(a)}</span>}
                <span>{a.status === "submitted" ? "Submitted" : "Updated"} {fmtAgo(stamp)}</span>
              </>
            )}
            {second && <span>Second try{fullDate(row.submittedAt || row.appliedAt) ? `: submitted ${fullDate(row.submittedAt || row.appliedAt)}` : ""}</span>}
            {open_ > 0 && <span className="font-medium text-red-700">{open_} need{open_ === 1 ? "s" : ""} you</span>}
            {(a.attempts ?? 0) > 1 && <span>{a.attempts} attempts</span>}
          </div>
        </div>
      </button>
      {canRetry && (
        <ActionButton variant="secondary" size="sm" className="shrink-0" icon={<RotateCw className="size-3.5" aria-hidden />} loading={retrying} loadingLabel="Retrying…" onClick={() => onRetry(a)}>Retry</ActionButton>
      )}
      <button type="button" tabIndex={-1} aria-hidden onClick={() => onToggle(a.id, isOpen)} className="flex shrink-0 items-center self-stretch py-5 pl-4 pr-6">
        <ChevronDown aria-hidden className={cn("size-5 shrink-0 text-gray-400 transition-transform", isOpen && "rotate-180 text-gray-900")} />
      </button>
      </div>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="space-y-8 px-6 pb-8">
              {/* When: posted, started, filled, submitted. */}
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-gray-900/10 pt-6 sm:grid-cols-4">
                {([
                  // No date: the board no longer lists the posting (closed), or the record has no posting to ask about.
                  ["Job posted", a.postedAt ? (a.postedDayOnly ? postedLabel(a).replace(/^Posted /, "") : fmt(a.postedAt)) : a.postedUnknown ? "Not shown: posting closed" : "Checking with the board…"],
                  // A second try: its own start and fill, not yet submitted. An application submitted again: the
                  // start of the try that was sent.
                  ["Started", fmt(second ? row.againStartedAt : a.firstSubmittedAt ? a.lastStartedAt || a.startedAt : a.startedAt)],
                  ["Filled", fmt(second ? try2?.filledAt || row.againFilledAt : a.filledAt)],
                  ["Submitted", second ? "" : fmt(a.submittedAt)],
                ] as [string, string][]).map(([k, v]) => (
                  <div key={k}>
                    <dt className={eyebrowCls}>{k}</dt>
                    <dd className={cn("mt-1 text-sm", v ? "text-gray-900" : "text-gray-400")}>{v || "—"}</dd>
                  </div>
                ))}
              </dl>

              <div className="flex flex-wrap items-center gap-3">
                {rec.jobUrl && (
                  <a href={rec.jobUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-2 rounded-full bg-gray-900 px-6 text-sm font-medium text-page hover:bg-gray-900/90">
                    Open application <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                )}
                <ActionButton variant="secondary" icon={<Download className="size-4" aria-hidden />} loading={downloading} loadingLabel="Preparing resume…" onClick={() => onDownload(rec)}>
                  Download resume
                </ActionButton>
                <ActionButton variant="secondary" icon={<Copy className="size-4" aria-hidden />} loading={copying} loadingLabel="Copying…" onClick={() => onCopy(rec)}>
                  Copy job description
                </ActionButton>
                {canRetry && <ActionButton variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} loading={retrying} loadingLabel="Retrying…" onClick={() => onRetry(a)}>Retry</ActionButton>}
                {canResolve && <ActionButton variant="secondary" onClick={() => onStatus(target, "submitted")}>Mark submitted</ActionButton>}
                {canResolve && <ActionButton variant="ghost" onClick={() => onStatus(target, "dismissed")}>{second ? "Drop this try" : "Dismiss"}</ActionButton>}
              </div>

              {/* The form, top to bottom: what was filled, and in red what still needs you. */}
              <section>
                <div className="flex items-baseline justify-between gap-4 border-b border-gray-900/10 pb-3">
                  <h4 className="text-base/6 font-medium text-gray-900">Application</h4>
                  {full && (
                    <p className="text-sm text-gray-500">
                      {items.filter((x) => !x.needs).length} filled{open_ ? <span className="text-red-700"> · {open_} need{open_ === 1 ? "s" : ""} you</span> : null}
                    </p>
                  )}
                </div>
                {!full ? (
                  // The record is on its way (one read).
                  <div className="space-y-3 py-4" aria-busy="true" aria-label="Loading the application">
                    {[0, 1, 2].map((i) => <div key={i} className="h-5 animate-pulse rounded bg-gray-900/5" />)}
                  </div>
                ) : items.length === 0 ? (
                  <p className="py-4 text-sm text-gray-500">No answers recorded.</p>
                ) : (
                  <ol>
                    {items.map((x, i) => (
                      // The line above each row; under one heading (the second job on), it starts a quarter in.
                      <li key={`${x.key}-${i}`} className={cn("relative grid gap-1 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-6", i > 0 && "before:absolute before:right-0 before:top-0 before:h-px before:bg-gray-900/5", i > 0 && (x.cont ? "before:left-1/4" : "before:left-0"), x.needs && "-mx-3 bg-red-50/60 px-3")}>
                        <div className={cn("text-sm/6", x.needs ? "font-medium text-red-700" : "text-gray-500")}>{x.label}</div>
                        <div className="min-w-0 text-sm/6">
                          {x.needs ? (
                            <p className="text-red-700">
                              <span className="font-mono text-xs uppercase tracking-widest">Needs you</span>
                              {x.note && <span className="mt-0.5 block text-red-600">{x.note}</span>}
                            </p>
                          ) : x.type === "file" && /resume|cv/i.test(x.label) ? (
                            <button type="button" onClick={() => onDownload(rec)} disabled={downloading} className="inline-flex items-center gap-1.5 break-all text-left text-gray-900 underline decoration-gray-900/30 underline-offset-4 hover:decoration-gray-900 disabled:opacity-50">
                              {x.answer || "Resume"} <Download className="size-3.5 shrink-0" aria-hidden />
                            </button>
                          ) : (
                            <>
                              {x.links ? (
                                <p className="break-words text-gray-900">
                                  {x.links.map((u, k) => (
                                    <React.Fragment key={u}>
                                      {k > 0 && <span className="mx-2 text-gray-300">|</span>}
                                      {linkify(u)}
                                    </React.Fragment>
                                  ))}
                                </p>
                              ) : (
                                <p className="whitespace-pre-wrap break-words text-gray-900">{linkify(x.answer)}</p>
                              )}
                              {x.detail && <p className="text-gray-500">{x.detail}</p>}
                              {x.prefilled && <p className="text-xs/5 text-gray-400">Filled in by the site (your résumé or an earlier application there)</p>}
                              {x.by === "you" && <p className="text-xs/5 text-gray-400">Changed by you in the review before it was filled</p>}
                              {x.by === "ai" && <p className="text-xs/5 text-gray-400">Rewritten by the AI at your word in the review, and approved by you</p>}
                              {x.more && <p className="mt-1 line-clamp-2 text-gray-500">{x.more}</p>}
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              {full?.lastError && (
                <div>
                  <p className={cn(eyebrowCls, "text-red-700")}>Last error</p>
                  <p className="mt-1 whitespace-pre-wrap break-all font-mono text-xs/5 text-red-700">{full.lastError}</p>
                </div>
              )}
              {/* Only the reasons themselves: a list of trace lines alone showed an empty "Stopped before submit:". */}
              {full && a.status !== "submitted" && Array.isArray(full.gateReasons) && full.gateReasons.some((r) => !/^trace:/.test(r)) && (
                <p className="text-sm text-gray-500">Stopped before submit: {full.gateReasons.filter((r) => !/^trace:/.test(r)).join("; ")}</p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

// The tab in use, remembered by this browser (and in memory where storage is refused). Read through
// useSyncExternalStore so the page's first paint matches the server's.
const TAB_KEY = "jw.applications.tab";
let tabNow: TabKey | null = null;
const tabSubs = new Set<() => void>();
const subscribeTab = (l: () => void) => { tabSubs.add(l); return () => { tabSubs.delete(l); }; };
function readTab(): TabKey {
  if (tabNow) return tabNow;
  try { const t = localStorage.getItem(TAB_KEY); if (t === "queue" || TABS.some((x) => x.key === t)) return t as TabKey; } catch { /* storage refused */ }
  return "attention";
}
function setTab(t: TabKey) {
  tabNow = t;
  try { localStorage.setItem(TAB_KEY, t); } catch { /* storage refused */ }
  for (const l of tabSubs) l();
}
const READ_AHEAD = 20; // whole records read ahead from the top of the list

export default function Applications({ user }: { user: AuthUser }) {
  // Every application as a summary row (hooks/useApplicationIndex): about 2 MB, not the 21 MB of full records.
  // The newest days arrive first (`complete` false): the top of the list is there at once; counts, the chart and a
  // search are whole once every day has arrived.
  const { rows, complete } = useApplicationIndexState(user?.uid);
  // The tab last used is the tab shown (this browser remembers it).
  const tab = useSyncExternalStore(subscribeTab, readTab, () => "attention" as TabKey);
  // One application open at a time; opening one closes the other and brings
  // the opened one's header to the top of the window, under the fixed bar.
  const [open, setOpen] = useState<string | null>(null);
  const toggle = useCallback((id: string, isOpen: boolean) => {
    setOpen(isOpen ? null : id);
    if (isOpen) return;
    // After the other row has closed (0.2s), so its height is gone from the page.
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-app="${CSS.escape(id)}"]`);
      if (!el) return;
      const bar = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
      window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - Math.max(bar, 0) - 12), behavior: "smooth" });
    }, 230);
  }, []);
  const [q, setQ] = useState("");
  // The list follows the search box a beat behind, so typing is never held up by filtering 4,000 rows.
  const needle = useDeferredValue(q).trim().toLowerCase();
  const { showToast } = useToast();

  // The open application's whole record, live while it is open (one document, not the collection).
  const [loaded, setLoaded] = useState<ApplicationRow | null>(null);
  useEffect(() => {
    if (!user?.uid || !open) return undefined;
    return onSnapshot(doc(db, "users", user.uid, "applications", open), (snap) => {
      const rec = snap.exists() ? ({ id: snap.id, ...snap.data() } as ApplicationRow) : null;
      if (rec) rememberRecord(user.uid, rec);
      setLoaded(rec);
    }, (err) => { console.error(err); showToast("Could not load the application", "error"); });
  }, [user?.uid, open, showToast]);
  // Only the record of the row that is open now: its live copy, and until that arrives the copy read ahead (below).
  const full = loaded && loaded.id === open ? loaded : cachedRecord(user?.uid, open);

  // users/{uid}.applicationsSince: the page lists only activity from then on.
  // Older records stay in the database (they are what stops a second
  // application to the same job), just not on this page.
  const [since, setSince] = useState(0);
  useEffect(() => {
    if (!user?.uid) return undefined;
    return onSnapshot(doc(db, "users", user.uid), (snap) => setSince(toDate(snap.data()?.applicationsSince as FirestoreDate | undefined)?.getTime() || 0), () => setSince(0));
  }, [user?.uid]);
  const shown = useMemo(() => (rows || []).filter((a) => when(a).getTime() >= since), [rows, since]);
  // Submitted per day (this browser's time zone), from DAILY_FROM on, newest
  // first, each split by board.
  const daily = useMemo(() => {
    const from = new Date(DAILY_FROM).getTime();
    const byDay = new Map<string, DayCount>();
    for (const a of rows || []) {
      if (a.status !== "submitted") continue;
      const t = toDate(a.firstSubmittedAt) || toDate(a.submittedAt) || toDate(a.appliedAt) || toDate(a.updatedAt);
      if (!t || t.getTime() < from) continue;
      const key = t.toLocaleDateString("en-CA");
      const d = byDay.get(key) || { key, total: 0, boards: {} };
      d.total++;
      const b = String(a.source || "other").toLowerCase().replace("ashbyhq", "ashby");
      d.boards[b] = (d.boards[b] || 0) + 1;
      byDay.set(key, d);
    }
    return [...byDay.values()].sort((x, y) => y.key.localeCompare(x.key));
  }, [rows]);

  // The Queue tab: what auto-apply will apply to next, in the order it will start them (applications/QueueList).
  const autoQueue = useAutoQueue(user?.uid);
  const queueRows = useMemo(() => orderQueue(autoQueue, rows), [autoQueue, rows]);
  const counts = useMemo<Record<TabKey, number>>(() => ({ ...(Object.fromEntries(TABS.map((t) => [t.key, shown.filter(t.match).length])) as Record<TabKey, number>), queue: queueRows.length }), [shown, queueRows]);
  const list = useMemo(() => {
    const t = TABS.find((x) => x.key === tab) || TABS[0];
    // Submitted: newest submission first. By the record's last change, any later touch of an old application (a
    // posting date filled in, a repair) put it at the top of the list (2026-12-11). The other tabs: last change first.
    const at = tab === "submitted"
      ? (a: ApplicationRow) => (toDate(a.submittedAt) || toDate(a.appliedAt) || when(a)).getTime()
      : (a: ApplicationRow) => when(a).getTime();
    return shown.filter(t.match)
      .filter((a) => !needle || `${a.companyName} ${a.jobTitle} ${a.org}`.toLowerCase().includes(needle))
      .sort((a, b) => at(b) - at(a));
  }, [shown, tab, needle]);

  const setStatus = useCallback(async (a: ApplicationRow, status: ApplicationStatus) => {
    const now = new Date().toISOString();
    // A second try at a submitted form. Submitted by hand: the try becomes the record (its start and fill, now as
    // the time submitted; the first submission's time is kept). Dropped: the application stays as it was sent.
    if (a.__second) {
      const t = a.again || null;
      const second: Record<string, unknown> = status === "submitted"
        ? { firstSubmittedAt: a.firstSubmittedAt || a.submittedAt || a.appliedAt || now, submittedAt: now, lastStartedAt: t?.startedAt || a.againStartedAt || now, filledAt: t?.filledAt || a.againFilledAt || now, ...(t?.answersLog ? { answersLog: t.answersLog } : {}), needsAttention: [], again: null, updatedAt: now }
        : { again: null, updatedAt: now };
      try { await updateDoc(doc(db, "users", user.uid, "applications", a.id), second); showToast(status === "submitted" ? "Marked submitted" : "Second try dropped", "success"); }
      catch (e) { console.error(e); showToast("Update failed", "error"); }
      return;
    }
    const patch: Record<string, FirestoreDate> = { status, updatedAt: now };
    if (status === "submitted") { patch.submittedAt = a.submittedAt || now; patch.appliedAt = a.appliedAt || now; if (a.needsAttention?.length || Number(a.needsCount) > 0) patch.attentionResolvedAt = now; }
    if (status === "dismissed") patch.dismissedAt = now;
    try { await updateDoc(doc(db, "users", user.uid, "applications", a.id), patch); showToast(`Marked ${STATUS[status]?.label.toLowerCase() || status}`, "success"); }
    catch (e) { console.error(e); showToast("Update failed", "error"); }
  }, [user.uid, showToast]);

  const [downloading, setDownloading] = useState<string | null>(null);
  // The resume JobWatch uploads for this job: its tailored resume, typeset and named as on the form.
  const downloadResume = useCallback(async (a: ApplicationRow) => {
    setDownloading(a.id);
    try {
      const fn = httpsCallable<Record<string, string | boolean>, { fileName?: string; pdfBase64?: string } | null>(functions, "tailoredResumeFile", { timeout: 300_000 });
      // asSent: the resume this application uploaded, as saved then (not one made again from today's Profile).
      const res = await fn({
        asSent: true,
        jobId: String(a.jobId || ""), source: String(a.source || ""), externalId: String(a.postingId || ""),
        applyUrl: String(a.jobUrl || ""), title: String(a.jobTitle || ""), companyName: String(a.companyName || ""),
      });
      const b64 = res.data?.pdfBase64;
      if (!b64) throw new Error("No resume returned");
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = res.data?.fileName || "Resume.pdf";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      console.error(e);
      showToast(e instanceof Error && /not in JobWatch/i.test(e.message) ? "This job is no longer in JobWatch, so its resume can't be rebuilt." : "Could not download the resume", "error");
    } finally {
      setDownloading(null);
    }
  }, [showToast]);

  // Retry: the server marks the application to be tried again now and wakes the extension (retryApplication). It
  // then shows under Retrying until the extension opens it. An application is also tried again by itself 10 to 15
  // minutes after it stops (up to three times); this is for the ones that are still here after that.
  const [retrying, setRetrying] = useState<string | null>(null);
  const retryApplication = useCallback(async (a: ApplicationRow) => {
    setRetrying(a.id);
    try {
      await httpsCallable<{ id: string }, { ok: boolean }>(functions, "retryApplication", { timeout: 30_000 })({ id: a.id });
      showToast("Retrying now: the extension will open it again", "success");
    } catch (e) {
      console.error(e);
      showToast(e instanceof Error && /cannot be retried/i.test(e.message) ? e.message : "Could not start the retry", "error");
    } finally {
      setRetrying(null);
    }
  }, [showToast]);

  const [copying, setCopying] = useState<string | null>(null);
  // The job as JobWatch saved it, as plain text: title, company, place, pay, who can apply, the requirements the
  // AI read from the posting, and the job text without the company's repeated wording (about us, benefits, legal).
  const copyJobDescription = useCallback(async (a: ApplicationRow) => {
    setCopying(a.id);
    try {
      const id = String(a.jobId || "");
      if (!id) throw new Error("gone");
      // The posting read again from its board (freshJobText), so the copy matches it as it is now; the saved text
      // when the board cannot be read again.
      const fresh = httpsCallable<{ jobId: string }, Pick<SavedJob, "jd" | "pay" | "jdEligibility">>(functions, "freshJobText", { timeout: 60_000 })({ jobId: id })
        .then((r) => r.data).catch(() => null);
      const [jobSnap, scoreSnap, now] = await Promise.all([
        getDoc(doc(db, "users", ADMIN_UID, "jobs", id)),
        getDoc(doc(db, "users", user.uid, "jobScores", id)).catch(() => null),
        fresh,
      ]);
      if (!jobSnap.exists()) throw new Error("gone");
      const job = { ...(jobSnap.data() as SavedJob), ...(now?.jd ? { jd: now.jd, pay: now.pay ?? null, jdEligibility: now.jdEligibility || [] } : {}) };
      const text = jobDescriptionText(a, job, (scoreSnap?.exists() ? scoreSnap.data() : null) as SavedScore | null);
      await navigator.clipboard.writeText(text);
      showToast("Job description copied", "success");
    } catch (e) {
      showToast(e instanceof Error && e.message === "gone" ? "This job is no longer saved in JobWatch." : "Could not copy the job description", "error");
    } finally {
      setCopying(null);
    }
  }, [user.uid, showToast]);

  // The first rows of the list are the ones the person opens: their whole records are read ahead (a moment after the
  // list settles), so opening one shows its answers at once.
  const topIds = list.slice(0, READ_AHEAD).map((a) => a.id).join("\n");
  useEffect(() => {
    if (!user?.uid || !topIds) return undefined;
    let alive = true;
    const t = setTimeout(() => { void readAhead(user.uid, topIds.split("\n"), () => alive); }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [user?.uid, topIds]);

  const tabLabel = tab === "queue" ? "Queue" : (TABS.find((t) => t.key === tab) || TABS[0]).label;
  const showBadge = tab === "attention";

  // Only the rows in and near the window are on the page (the Submitted tab put 169,000 elements on it: 150 MB,
  // 2026-12-10). The list scrolls with the window; `listTop` is where it starts on the page, measured again whenever
  // the page above it changes height (the chart arriving, the window resized).
  const listRef = useRef<HTMLUListElement>(null);
  const [listTop, setListTop] = useState(0);
  const hasList = rows !== null && list.length > 0;
  useLayoutEffect(() => {
    if (!hasList) return undefined;
    const measure = () => { const el = listRef.current; if (el) setListTop(Math.round(el.getBoundingClientRect().top + window.scrollY)); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    window.addEventListener("resize", measure);
    return () => { ro.disconnect(); window.removeEventListener("resize", measure); };
  }, [hasList]);
  const virtual = useWindowVirtualizer({
    count: list.length,
    estimateSize: () => 117,
    overscan: 6,
    scrollMargin: listTop,
    getItemKey: (i) => list[i]?.id ?? i,
  });

  return (
    <div className="page-wrapper">
      <PageHeader
        heading="Applications"
        subheading={
          <>
            Every form the extension filled, in the form&apos;s own order, with what still needs you.
            {since > 0 && <> Showing activity since {new Date(since).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.</>}
          </>
        }
      />

      <div className="space-y-6">
        {complete ? <SubmittedPerDay daily={daily} /> : <div className="h-[392px] rounded-2xl bg-white shadow-sm ring-1 ring-gray-200" aria-hidden />}

        <section className={cn("overflow-hidden", cardSurfaceCls)}>
          <div className="flex flex-col gap-4 border-b border-gray-900/10 px-6 py-5">
            <div className="-mx-1 flex gap-1 overflow-x-auto no-scrollbar">
              {[{ key: "queue" as TabKey, label: "Queue" }, ...TABS].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={cn("inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-1.5 text-sm transition-colors", tab === t.key ? "bg-gray-900 text-page" : "text-gray-500 hover:bg-gray-900/5 hover:text-gray-900")}
                >
                  {t.label}
                  <span className={cn("font-mono text-xs", tab === t.key ? "text-page/70" : "text-gray-400")}>{complete || (t.key === "queue" && autoQueue) ? counts[t.key] ?? 0 : "…"}</span>
                </button>
              ))}
            </div>
            <SearchInput id="applications-search" aria-label="Search applications" placeholder="Search by company or role" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>

          <div className="flex items-center justify-between px-6 pt-4 text-gray-500">
            <p className={eyebrowCls}>{tabLabel}{complete && <span className="text-gray-400"> ({tab === "queue" ? queueRows.length : list.length})</span>}</p>
          </div>

          {tab === "queue" ? (
            autoQueue === null ? (
              <div className="divide-y divide-gray-900/10">{Array.from({ length: 6 }).map((_, i) => <JobRowSkeleton key={i} right={0} />)}</div>
            ) : <QueueList rows={queueRows} savedAt={autoQueue.at} needle={needle} onlyCompanies={autoQueue.onlyCompanies === true} />
          ) : rows === null || (!complete && list.length === 0) ? (
            <div className="divide-y divide-gray-900/10">
              {Array.from({ length: 6 }).map((_, i) => <JobRowSkeleton key={i} right={0} />)}
            </div>
          ) : list.length === 0 ? (
            <div className="px-6 py-24 text-center">
              <p className="text-sm font-medium text-gray-900">Nothing here</p>
              <p className="mt-1 text-sm text-gray-500">{q.trim() ? "No applications match your search." : "Open a job form with the extension and it will show up here."}</p>
            </div>
          ) : (
            <ul ref={listRef} className="relative mt-2 border-t border-gray-900/10" style={{ height: virtual.getTotalSize() }}>
              {virtual.getVirtualItems().map((v) => {
                const a = list[v.index];
                if (!a) return null;
                const isOpen = open === a.id;
                return (
                  <li
                    key={v.key}
                    data-index={v.index}
                    ref={virtual.measureElement}
                    className="absolute left-0 top-0 w-full border-b border-gray-900/10"
                    style={{ transform: `translateY(${v.start - virtual.options.scrollMargin}px)` }}
                  >
                    <AppRow
                      a={a}
                      full={isOpen ? full : null}
                      isOpen={isOpen}
                      showBadge={showBadge}
                      downloading={downloading === a.id}
                      copying={copying === a.id}
                      onToggle={toggle}
                      onStatus={setStatus}
                      onDownload={downloadResume}
                      onCopy={copyJobDescription}
                      onRetry={retryApplication}
                      retrying={retrying === a.id}
                      second={tab !== "submitted" && againState(a) !== ""}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

// ── The form, in order ───────────────────────────────────────────────────────

/** by: an answer the person changed in the extension's review window ("you"), or had the AI rewrite there ("ai"). */
interface FormItem { key: string; label: string; answer: string; type: string; needs: boolean; note: string; detail?: string; more?: string; links?: string[]; cont?: boolean; prefilled?: boolean; by?: "you" | "ai" }

// Records from before the form's order was saved: the person's details, then
// the board's questions by id (Greenhouse numbers them down the form), then
// the voluntary and EEO questions, then the rest.
const FRONT = ["first_name", "last_name", "preferred", "name", "email", "phone", "country", "location", "resume", "cover", "linkedin", "github", "website", "portfolio"];
const EEO = /gender|race|hispanic|latino|veteran|disability|ethnic|pronoun|sexual|transgender/i;
function fallbackRank(key: string, label: string): number {
  const k = `${key} ${label}`.toLowerCase();
  const front = FRONT.findIndex((f) => k.includes(f));
  if (front >= 0 && !/^question_/.test(key)) return front;
  if (EEO.test(k)) return 3e12;
  if (/^(rescue|consent):/.test(key)) return 4e12;
  const n = key.match(/(\d{3,})/);
  return n ? 1e3 + Number(n[1]) % 1e12 : 2e12;
}

function formItems(a: ApplicationRow): FormItem[] {
  const log = a.answersLog;
  const entries: [string, AnswerLogEntry][] = Array.isArray(log) ? log.map((v, i) => [String(i), v]) : log && typeof log === "object" ? Object.entries(log) : [];
  // Every field is saved, the ones left blank too ("empty"); the blank ones are not listed here.
  const filled = entries
    .filter(([, v]) => !(v?.source === "empty" && !String(v?.answer ?? "").trim()))
    .map(([key, v]) => ({ key, label: String(v?.label || key), answer: String(v?.answer ?? ""), type: String(v?.type || ""), needs: false, note: "", order: v?.order, prefilled: v?.source === "prefilled", by: v?.source === "you" ? "you" as const : v?.source === "ai-revised" ? "ai" as const : undefined }));
  const needs = (a.status !== "submitted" && Array.isArray(a.needsAttention) ? a.needsAttention : [])
    .map((n) => ({ key: String(n.path || n.label || ""), label: String(n.label || n.path || ""), answer: "", type: "", needs: true, note: String(n.note || ""), order: n.order }));
  // An item still open is shown once, as open.
  const openKeys = new Set(needs.flatMap((n) => [n.key, n.label.toLowerCase()]));
  const all = [...filled.filter((f) => !openKeys.has(f.key) && !openKeys.has(f.label.toLowerCase())), ...needs];
  const ordered = all.every((x) => Number.isFinite(x.order));
  const sorted = all
    .map((x, i) => ({ x, r: ordered ? Number(x.order) : x.needs && !Number.isFinite(x.order) ? 5e12 + i : fallbackRank(x.key, x.label), i }))
    .sort((p, q) => p.r - q.r || p.i - q.i)
    .map(({ x }) => x);
  // What the person knows about themselves (name, email, phone) and the
  // voluntary self-identification questions are left out; anything still open is always shown.
  // A cover letter recorded before its text was kept ("<cover letter>") has nothing to show.
  // Workday's terms-and-conditions tick ("Yes, I have read and consent to the terms and conditions") says nothing
  // worth reading again.
  const terms = (x: FormItem) => a.source === "workday" && /\bterms (and|&) conditions\b/i.test(x.label) && /^(checked|yes|true)$/i.test(x.answer.trim());
  const shown = sorted.filter((x) => x.needs || !(PERSONAL.test(x.label.trim()) || SELF_ID.test(x.label) || x.answer.trim() === "<cover letter>" || terms(x)));
  return groupLinks(groupAddress(groupGreenhouse(groupWorkday(shown))));
}

const PERSONAL = /^(legal |preferred |full |given |family )?(first |last |middle )?name\b(?!.*\b(school|company|employer|university|reference)\b)|^(e-?mail|email address|confirm email)\b|^(phone|mobile|cell)( number| device type| type| extension)?\b|^(country )?phone code\b|^(preferred name|surname)\b/i;
const SELF_ID = /\b(gender|race\b|ethnicit|hispanic|latin[oax]\b|veteran|disabilit|sexual orientation|transgender|pronoun|how do you identify)/i;

// Workday's work experience and education: a set of numbered boxes per job
// ("job-title:text#2", "company:text#2", "from:date#2" …) and per degree, shown
// as one row each: "Job Title, Company - Location", then "From … to Present"
// (I currently work here) or "From … to …"; "Degree, Field of Study" under the
// school. The "To" boxes skip the current job (Workday hides its "To"), so they
// go to the jobs in order that are not current; "From" boxes past the last job
// are the degrees' own.
const WD_KEY = /^([a-z0-9-]+):[a-z]+#(\d+)$/;
const monthYear = (v: string) => {
  const m = String(v || "").trim().match(/^(\d{1,2})\/(\d{4})$/);
  return m ? new Date(Number(m[2]), Number(m[1]) - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }) : String(v || "").trim();
};

// One job or one degree, the same on every board: "Senior Software Engineer at Runn Technologies", then
// "June 2026 to Present" (and the place, when the form asked it); "Master's Degree in Computer Science at
// California State University, East Bay", then its dates.
const roleLine = (title?: string, company?: string) => [title, company].filter(Boolean).join(" at ");
const degreeLine = (degree?: string, field?: string, school?: string) => [[degree, field].filter(Boolean).join(" in "), school].filter(Boolean).join(" at ");
const spanLine = (from?: string, to?: string, current?: boolean, place?: string) => {
  const f = monthYear(from || ""), t = current ? "Present" : monthYear(to || "");
  return [f && t ? `${f} to ${t}` : f ? `From ${f}` : t ? `Until ${t}` : "", place].filter(Boolean).join(" · ");
};
function groupWorkday(items: FormItem[]): FormItem[] {
  type Role = { title?: string; company?: string; location?: string; from?: string; to?: string; current?: boolean; desc?: string };
  type Degree = { school?: string; degree?: string; field?: string; from?: string; to?: string };
  const roles = new Map<number, Role>(), degrees = new Map<number, Degree>();
  const tos: [number, string][] = [], froms: [number, string][] = [];
  const used = new Set<FormItem>();
  const role = (n: number) => roles.get(n) || roles.set(n, {}).get(n)!;
  const degree = (n: number) => degrees.get(n) || degrees.set(n, {}).get(n)!;
  for (const x of items) {
    const m = !x.needs ? x.key.match(WD_KEY) : null;
    if (!m) continue;
    const [, name, num] = m; const n = Number(num), v = x.answer.trim();
    if (name === "job-title") role(n).title = v;
    else if (name === "company") role(n).company = v;
    else if (name === "location" && /^location$/i.test(x.label.trim())) role(n).location = v;
    else if (name === "i-currently-work-here") role(n).current = /^(checked|yes|true)$/i.test(v);
    else if (name === "role-description") role(n).desc = v;
    else if (name === "from") froms.push([n, v]);
    else if (name === "to") tos.push([n, v]);
    else if (/^school-or-university$/.test(name)) degree(n).school = v;
    else if (name === "degree") degree(n).degree = v;
    else if (name === "field-of-study") degree(n).field = v;
    else if (/^to-actual-or-expected$/.test(name)) degree(n).to = v;
    else continue;
    used.add(x);
  }
  // Only real jobs and degrees ("Location" alone, "From" alone are not a group).
  const jobs = [...roles].filter(([, r]) => r.title || r.company).sort((a, b) => a[0] - b[0]);
  const degs = [...degrees].filter(([, d]) => d.school || d.degree || d.field).sort((a, b) => a[0] - b[0]);
  if (!jobs.length && !degs.length) return items;
  froms.sort((a, b) => a[0] - b[0]);
  tos.sort((a, b) => a[0] - b[0]);
  jobs.forEach(([n], i) => { const f = froms.find(([k]) => k === n) || froms[i]; if (f) roles.get(n)!.from = f[1]; });
  const eduFroms = froms.filter(([k]) => !jobs.some(([n]) => n === k)).slice(0, degs.length);
  degs.forEach(([n], i) => { if (eduFroms[i]) degrees.get(n)!.from = eduFroms[i][1]; });
  let t = 0;
  for (const [n, r] of jobs) if (!r.current && tos[t]) roles.get(n)!.to = tos[t++][1];
  const workRows: FormItem[] = jobs.map(([n, r], i) => ({
    key: `work-${n}`, label: i === 0 ? "Work experience" : "", cont: i > 0, type: "text", needs: false, note: "",
    answer: roleLine(r.title, r.company),
    detail: spanLine(r.from, r.to, r.current, r.location),
    more: r.desc || "",
  }));
  // As the jobs: one "Education" heading, "Degree, Field of Study - School", the dates under it.
  const eduRows: FormItem[] = degs.map(([n, d], i) => ({
    key: `education-${n}`, label: i === 0 ? "Education" : "", cont: i > 0, type: "text", needs: false, note: "",
    answer: degreeLine(d.degree, d.field, d.school),
    detail: spanLine(d.from, d.to),
  }));
  // Each block where its first box was.
  const out: FormItem[] = [];
  let work = false, edu = false;
  for (const x of items) {
    if (!used.has(x)) { out.push(x); continue; }
    const m = x.key.match(WD_KEY)!;
    const isEdu = /^(school-or-university|degree|field-of-study|to-actual-or-expected)$/.test(m[1]) || (m[1] === "from" && !jobs.some(([n]) => n === Number(m[2])));
    if (isEdu && !edu) { out.push(...eduRows); edu = true; }
    if (!isEdu && !work) { out.push(...workRows); work = true; }
  }
  if (!work) out.push(...workRows);
  if (!edu) out.push(...eduRows);
  return out;
}

// Greenhouse's employment and education boxes, one per field ("Company name", "Title", "Start date month",
// "Start date year"…, keyed jw:company-name-0, jw:start-date-year-0 for the jobs and jw:start-year--0 for the
// schools; School, Degree and Discipline by their labels): shown as Workday's are, one row per job and per degree.
// A job with no end month or year filled is the current one ("Present": the form hides its end date).
const GH_JOB = /^jw:(company-name|title|start-date-month|start-date-year|end-date-month|end-date-year)-(\d+)$/;
const GH_EDU_DATE = /^jw:(start-month|start-year|end-month|end-year)--(\d+)$/;
const GH_EDU_FIELD = /^(rescue:)?(school|degree|discipline)$/i;
const GH_PLAIN_DATE = /^(rescue:)?(start|end) date (month|year)$/i;
function groupGreenhouse(items: FormItem[]): FormItem[] {
  type Job = { company?: string; title?: string; sm?: string; sy?: string; em?: string; ey?: string };
  type Edu = { school?: string; degree?: string; field?: string; sm?: string; sy?: string; em?: string; ey?: string };
  const jobs = new Map<number, Job>(), edus = new Map<number, Edu>();
  const used = new Set<FormItem>();
  const kindOf = new Map<FormItem, "job" | "edu">();
  const job = (n: number) => jobs.get(n) || jobs.set(n, {}).get(n)!;
  const edu = (n: number) => edus.get(n) || edus.set(n, {}).get(n)!;
  const KEY: Record<string, keyof Job> = { "company-name": "company", title: "title", "start-date-month": "sm", "start-date-year": "sy", "end-date-month": "em", "end-date-year": "ey" };
  const EKEY: Record<string, keyof Edu> = { "start-month": "sm", "start-year": "sy", "end-month": "em", "end-year": "ey" };
  for (const x of items) {
    if (x.needs) continue;
    const v = x.answer.trim();
    let m = x.key.match(GH_JOB);
    if (m) { job(Number(m[2]))[KEY[m[1]]] = v; used.add(x); kindOf.set(x, "job"); continue; }
    m = x.key.match(GH_EDU_DATE);
    if (m) { edu(Number(m[2]))[EKEY[m[1]]] = v; used.add(x); kindOf.set(x, "edu"); continue; }
    m = x.key.match(GH_EDU_FIELD);
    if (m && x.label.trim().toLowerCase() === m[2].toLowerCase()) {
      const e = edu(0); const f = m[2].toLowerCase();
      if (f === "school") e.school = v; else if (f === "degree") e.degree = v; else e.field = v;
      used.add(x); kindOf.set(x, "edu"); continue;
    }
    // Greenhouse's own education dates (the server's fill, by label): the first school's, when the boxes above
    // did not give them already.
    m = x.key.match(GH_PLAIN_DATE);
    if (m && edus.size + items.filter((y) => GH_EDU_FIELD.test(y.key)).length > 0) {
      const e = edu(0); const k = `${m[2][0].toLowerCase()}${m[3][0].toLowerCase()}` as "sm" | "sy" | "em" | "ey";
      if (!e[k]) e[k] = v;
      used.add(x); kindOf.set(x, "edu"); continue;
    }
  }
  const jobList = [...jobs].filter(([, j]) => j.title || j.company).sort((a, b) => a[0] - b[0]);
  const eduList = [...edus].filter(([, e]) => e.school || e.degree || e.field).sort((a, b) => a[0] - b[0]);
  if (!jobList.length && !eduList.length) return items;
  const when = (mo?: string, yr?: string) => [mo, yr].filter(Boolean).join(" ");
  const workRows: FormItem[] = jobList.map(([n, j], i) => ({
    key: `gh-work-${n}`, label: i === 0 ? "Work experience" : "", cont: i > 0, type: "text", needs: false, note: "",
    answer: roleLine(j.title, j.company),
    detail: spanLine(when(j.sm, j.sy), when(j.em, j.ey), !j.em && !j.ey && !!(j.sm || j.sy)),
  }));
  const eduRows: FormItem[] = eduList.map(([n, e], i) => ({
    key: `gh-education-${n}`, label: i === 0 ? "Education" : "", cont: i > 0, type: "text", needs: false, note: "",
    answer: degreeLine(e.degree, e.field, e.school),
    detail: spanLine(when(e.sm, e.sy), when(e.em, e.ey)),
  }));
  // Each block where its first box was; boxes of a block that has no row (dates alone) stay as they were.
  const out: FormItem[] = [];
  let work = false, ed = false;
  for (const x of items) {
    if (!used.has(x)) { out.push(x); continue; }
    const k = kindOf.get(x);
    if (k === "job" && jobList.length) { if (!work) { out.push(...workRows); work = true; } continue; }
    if (k === "edu" && eduList.length) { if (!ed) { out.push(...eduRows); ed = true; } continue; }
    out.push(x);
  }
  return out;
}

// Links (LinkedIn, GitHub, a website: Workday asks "URL" three times) as one
// "Links" row where the first was, separated by "|".
const LINK_ONLY = /^(?:https?:\/\/|www\.)\S+$|^(?:[a-z0-9-]+\.)?(?:linkedin|github|gitlab)\.com\/\S+$/i;
function groupLinks(items: FormItem[]): FormItem[] {
  const links = items.filter((x) => !x.needs && LINK_ONLY.test(x.answer.trim()) && /\b(url|link|website|web site|portfolio|linkedin|github|gitlab|profile|site|blog)\b/i.test(x.label));
  if (links.length < 2) return items;
  const first = items.indexOf(links[0]);
  const rest = items.filter((x) => !links.includes(x));
  // One link once, however it was written: Workday's "LinkedIn" box and its "URL" box both got the profile, as
  // "https://www.linkedin.com/in/…" and "https://linkedin.com/in/…".
  const same = (u: string) => u.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
  const urls = links.map((x) => x.answer.trim()).filter((u, i, all) => all.findIndex((v) => same(v) === same(u)) === i);
  rest.splice(Math.min(first, rest.length), 0, { key: "links", label: "Links", answer: urls.join(" | "), links: urls, type: "text", needs: false, note: "" });
  return rest;
}

// The address boxes (Workday asks line 1, line 2, city, state, postal code in
// turn) as one "Address" line where the first of them was.
const ADDRESS_PART = /^(address( line)? ?(1|2|one|two)?|street( address)?|city|town|state|province|region|postal code|zip( code)?|postcode|county)$/i;
function groupAddress(items: FormItem[]): FormItem[] {
  const parts = items.filter((x) => !x.needs && ADDRESS_PART.test(x.label.trim()));
  if (!parts.some((x) => /^(address|street)/i.test(x.label.trim())) || parts.length < 2) return items;
  const pick = (re: RegExp) => parts.filter((x) => re.test(x.label.trim())).map((x) => x.answer.trim()).filter(Boolean);
  const state = pick(/^(state|province|region)$/i)[0] || "";
  const zip = pick(/^(postal code|zip( code)?|postcode)$/i)[0] || "";
  const line = [...pick(/^(address|street)/i), ...pick(/^(city|town)$/i), [state, zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const first = items.indexOf(parts[0]);
  const rest = items.filter((x) => !parts.includes(x));
  rest.splice(Math.min(first, rest.length), 0, { key: "address", label: "Address", answer: line, type: "text", needs: false, note: "" });
  return rest;
}

// Links in an answer open in a new tab.
const URL_RE = /((?:https?:\/\/|www\.)[^\s<>()"]+|\b(?:linkedin\.com|github\.com)\/[^\s<>()"]+)/gi;
function linkify(text: string): React.ReactNode {
  const parts = String(text || "").split(URL_RE);
  if (parts.length === 1) return text || "—";
  return parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const clean = part.replace(/[.,;:!?]+$/, "");
    const href = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    return (
      <React.Fragment key={i}>
        <a href={href} target="_blank" rel="noopener noreferrer" className="underline decoration-gray-900/30 underline-offset-4 hover:decoration-gray-900">{clean}</a>
        {part.slice(clean.length)}
      </React.Fragment>
    );
  });
}

/** The saved job fields the copy uses (users/{admin}/jobs/{id}). */
interface SavedJob {
  title?: string; companyName?: string; locationName?: string; jobUrl?: string; workplaceType?: string;
  jd?: string; fullDescription?: string;
  pay?: { text?: string[]; min?: number; max?: number; currency?: string; period?: string } | null;
  jdEligibility?: { kind?: string; sentence?: string }[];
}
/** The AI's reading of the posting (users/{uid}/jobScores/{id}). */
interface SavedScore { fit?: { requirements?: { requirement?: string; need?: string }[]; minYears?: number | null } }

const money = (n: number, cur = "USD") => {
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD", maximumFractionDigits: n < 1000 ? 2 : 0 }).format(n); } catch { return `${n}`; }
};
const textOf = (html: string) => html.replace(/<\s*(br|\/p|\/li|\/h\d|\/div)\b[^>]*>/gi, "\n").replace(/<li[^>]*>/gi, "• ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
  .split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean)
  // Headings ("## What you’ll do") as their own line with a blank line before them.
  .map((l, i) => (/^## /.test(l) ? `${i ? "\n" : ""}${l.slice(3)}` : l)).join("\n");

function jobDescriptionText(a: ApplicationRow, j: SavedJob, s: SavedScore | null): string {
  const out: string[] = [];
  out.push(`${j.title || a.jobTitle || "Untitled role"} at ${j.companyName || a.companyName || "Unknown company"}`);
  const where = [j.locationName, j.workplaceType && !new RegExp(j.workplaceType, "i").test(j.locationName || "") ? j.workplaceType : ""].filter(Boolean).join(" · ");
  if (where) out.push(`Location: ${where}`);
  const p = j.pay;
  if (p && Number.isFinite(p.min) && Number.isFinite(p.max)) {
    const per = p.period ? ` per ${p.period}` : "";
    out.push(`Pay: ${money(p.min as number, p.currency)}${p.max !== p.min ? ` to ${money(p.max as number, p.currency)}` : ""}${per}`);
  } else if (p?.text?.length) out.push(`Pay: ${p.text.join(" ")}`);
  if (j.jobUrl || a.jobUrl) out.push(`Link: ${j.jobUrl || a.jobUrl}`);
  // 1. The posting's own words: the job text (the company's repeated about-us, benefits and legal wording left out),
  // then its sentences on who can apply and where (sponsorship, citizenship, clearance, on-site).
  const body = textOf(String(j.jd || j.fullDescription || ""));
  if (body) out.push("", "Job description (from the posting)", body);
  const elig = (j.jdEligibility || []).map((e) => e.sentence).filter(Boolean) as string[];
  if (elig.length) out.push("", "Who can apply and where (from the posting)", ...[...new Set(elig)].map((x) => `• ${x}`));
  // 2. JobWatch's AI summary of the posting's requirements, as it scored the job: labelled, never mixed with the posting.
  const reqs = s?.fit?.requirements || [];
  const must = reqs.filter((q) => q.need !== "nice" && q.requirement), nice = reqs.filter((q) => q.need === "nice" && q.requirement);
  if (must.length || nice.length || s?.fit?.minYears) {
    out.push("", "Requirements in short (JobWatch's AI summary of the posting)");
    if (s?.fit?.minYears) out.push(`Experience asked: ${s.fit.minYears}+ years`);
    if (must.length) out.push("Must have:", ...must.map((q) => `• ${q.requirement}`));
    if (nice.length) out.push("Nice to have:", ...nice.map((q) => `• ${q.requirement}`));
  }
  return out.join("\n").trim() + "\n";
}
