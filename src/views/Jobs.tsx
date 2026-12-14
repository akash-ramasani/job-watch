"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { arrayRemove, arrayUnion, doc, onSnapshot, setDoc, type Unsubscribe } from "firebase/firestore";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { panelIn, panelOut } from "../lib/motion";
import { httpsCallable, type HttpsCallableOptions } from "firebase/functions";
import { functions } from "../firebase";
import { db } from "../firestore";
import { useApplicationIndex } from "../hooks/useApplicationIndex";
import { usePageVisible } from "../hooks/usePageVisible";
import { useToast } from "../components/Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import { useDataCache } from "../contexts/DataCacheContext";
import { track } from "../lib/analytics";
import { contactFromUser, downloadResumePdf, downloadResumeTex } from "../lib/resumeDownloads";
import TailoredResumeModal from "../components/Resume/TailoredResumeModal";
import { isRelatedJob, useJobTypes, standingFor } from "../lib/jobRelevance";
import { titleCase } from "../lib/titleCase";
import { companyExcluder } from "../lib/companyExclude";
import { useShownCount } from "../hooks/useShownCount";
import type { AuthUser, Preferences, UserMeta } from "../types";
import type { CompanyOption, CompanyStat, JobRow, JobScore, LocationToken, StoredJob } from "../types/jobs";
import type { TailoredResumeData, TailoredResumeState } from "../types/profile";
import {
  ActionButton,
  Badge,
  EmptyState,
  IconButton,
  JobRowSkeleton,
  ListCard,
  ListRow,
  Page,
  ScrollRow,
  SearchInput,
  SegmentedControl,
  ToggleChip,
  Tooltip,
  cardDivideCls,
  cardDividerCls,
  cardSurfaceCls,
  cn,
  eyebrowCls,
  labelCls,
  type SegmentedOption,
} from "../components/kit";

/** The time windows beside the heading ("t" in the URL). */
const TIMEFRAMES: SegmentedOption<string>[] = [
  { value: "all", label: "All Jobs" },
  { value: "24h", label: "Last 24h" },
  { value: "12h", label: "Last 12h" },
  { value: "6h", label: "Last 6h" },
  { value: "1h", label: "Last 1h" },
];

interface JobsProps {
  user: AuthUser;
  userMeta: UserMeta | null;
  preferences: Preferences;
}

/** The "Resume" popup's state, holding the whole job the resume is for. */
type ResumePopupState = Omit<TailoredResumeState, "job"> & { job: JobRow | null };

/** What generateTailoredResume answers with. */
type TailoredResumeResult = TailoredResumeData & { cached?: boolean };

/** Submitted applications: job ids, and company + title keys (roleKey). */
interface AppliedJobs {
  ids: Set<string>;
  roles: Set<string>;
  /** "greenhouse|4665557005": the board and its posting id, for records that carry no job id. */
  posts: Set<string>;
}

/** A job's board and posting id from its id ("greenhouse|<company>|4665557005_9573556c"). */
const postOf = (source: unknown, id: unknown): string => {
  const last = String(id || "").split("|").pop() || "";
  const ext = last.replace(/_[0-9a-f]{8}$/i, "").toLowerCase();
  return ext ? `${String(source || "").toLowerCase().replace("ashbyhq", "ashby")}|${ext}` : "";
};

/** A Firestore Timestamp, or anything else that can hand back a Date. */
const hasToDate = (v: unknown): v is { toDate: () => Date } => Boolean((v as { toDate?: unknown } | null | undefined)?.toDate);

/** Same role at the same company (functions/lib/apply/ledger.cjs roleKeyOf, 2026-12-05):
 *  a team in parentheses counts ("Software Engineer (Backend)"), a location,
 *  work-mode, req-id or contract tag does not. Keep the two in step. */
const ROLE_TAG_PAREN = /remote|hybrid|on.?site|in.?office|office|\b(us|usa|u\.s\.a?|united states|north america|americas|canada|uk|united kingdom|emea|apac|latam|europe|eu|global|anywhere|worldwide|nationwide)\b|,|\d{3,}|\b(req|requisition|job|id|ref)\b|\b(san francisco|sf|bay area|new york|nyc|seattle|austin|boston|chicago|los angeles|la|denver|atlanta|dallas|houston|miami|portland|san diego|san jose|palo alto|mountain view|menlo park|sunnyvale|washington|dc|philadelphia|pittsburgh|toronto|vancouver|london|dublin|berlin|bangalore|bengaluru|hyderabad|singapore|sydney|tel aviv|remote first)\b|^[a-z]{2}$|\b(contract|temporary|temp|full.?time|part.?time|fte|w2|1099|c2c)\b/;
const roleKey = (company: unknown, title: unknown): string => {
  const n = (v: unknown): string => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const t = n(String(title || "").toLowerCase().replace(/\(([^()]*)\)/g, (m, inner: string) => (ROLE_TAG_PAREN.test(inner.trim()) ? " " : ` ${inner} `)));
  // The company without spaces: one board writes "Scale AI", another "SCALEAI".
  const c = n(String(company || "").replace(/\(.*?\)/g, " ")).replace(/ /g, "");
  return c && t ? `${c}|${t}` : "";
};


/**
 * The link a job opens. A Greenhouse job hosted on the company's own site ("storable.com/…/careers/?gh_jid=…") opened
 * that site, where the extension does not run; it opens Greenhouse's own application form instead, which the
 * extension fills (boards.greenhouse.io/embed/job_app?token=… sends it to the right company's form).
 */
function openUrlFor(source: unknown, id: string, url: string): string {
  if (!/greenhouse/i.test(String(source || "")) || !url || /greenhouse\.io\//i.test(url)) return url || "#";
  const fromUrl = url.match(/[?&]gh_jid=(\d+)/i)?.[1];
  const fromId = (String(id).split("|").pop() || "").replace(/_[0-9a-f]{8}$/i, "");
  const token = fromUrl || (/^\d+$/.test(fromId) ? fromId : "");
  return token ? `https://boards.greenhouse.io/embed/job_app?token=${token}` : url;
}

const US_STATES = [
  { code: "AL", name: "Alabama" }, { code: "AK", name: "Alaska" }, { code: "AZ", name: "Arizona" },
  { code: "AR", name: "Arkansas" }, { code: "CA", name: "California" }, { code: "CO", name: "Colorado" },
  { code: "CT", name: "Connecticut" }, { code: "DE", name: "Delaware" }, { code: "FL", name: "Florida" },
  { code: "GA", name: "Georgia" }, { code: "HI", name: "Hawaii" }, { code: "ID", name: "Idaho" },
  { code: "IL", name: "Illinois" }, { code: "IN", name: "Indiana" }, { code: "IA", name: "Iowa" },
  { code: "KS", name: "Kansas" }, { code: "KY", name: "Kentucky" }, { code: "LA", name: "Louisiana" },
  { code: "ME", name: "Maine" }, { code: "MD", name: "Maryland" }, { code: "MA", name: "Massachusetts" },
  { code: "MI", name: "Michigan" }, { code: "MN", name: "Minnesota" }, { code: "MS", name: "Mississippi" },
  { code: "MO", name: "Missouri" }, { code: "MT", name: "Montana" }, { code: "NE", name: "Nebraska" },
  { code: "NV", name: "Nevada" }, { code: "NH", name: "New Hampshire" }, { code: "NJ", name: "New Jersey" },
  { code: "NM", name: "New Mexico" }, { code: "NY", name: "New York" }, { code: "NC", name: "North Carolina" },
  { code: "ND", name: "North Dakota" }, { code: "OH", name: "Ohio" }, { code: "OK", name: "Oklahoma" },
  { code: "OR", name: "Oregon" }, { code: "PA", name: "Pennsylvania" }, { code: "RI", name: "Rhode Island" },
  { code: "SC", name: "South Carolina" }, { code: "SD", name: "South Dakota" }, { code: "TN", name: "Tennessee" },
  { code: "TX", name: "Texas" }, { code: "UT", name: "Utah" }, { code: "VT", name: "Vermont" },
  { code: "VA", name: "Virginia" }, { code: "WA", name: "Washington" }, { code: "WV", name: "West Virginia" },
  { code: "WI", name: "Wisconsin" }, { code: "WY", name: "Wyoming" }, { code: "DC", name: "DC" },
];

function timeAgoFromFirestore(ts: unknown): string {
  if (!hasToDate(ts)) return "N/A";
  const d = ts.toDate();
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / (1000 * 60));
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (mins > 0) return `${mins}m ago`;
  return "just now";
}

function shortAgoFromDate(date: unknown): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "N/A";
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / (1000 * 60));
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d`;
  if (hours > 0) return `${hours}h`;
  if (mins > 0) return `${mins}m`;
  return "Now";
}

function extractStateCodesFromLocationTokens(tokensOrString: LocationToken[] | string): string[] {
  const tokens = Array.isArray(tokensOrString) ? tokensOrString : [tokensOrString].filter(Boolean);
  const found = new Set<string>();
  for (const t of tokens) {
    const upper = String(t || "").toUpperCase();
    const matches = upper.match(/\b[A-Z]{2}\b/g) || [];
    for (const m of matches) {
      if (US_STATES.some((s) => s.code === m)) found.add(m);
    }
  }
  return Array.from(found);
}

export default function Jobs({ user, userMeta, preferences }: JobsProps) {
  const { showToast } = useToast();
  const { getCompanyStats } = useDataCache();

  const searchParams = useSearchParams();

  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [selectedKeys, setSelectedKeys] = useState(
    () => (searchParams.get("companies") || "").split(",").map(s => s.trim()).filter(Boolean)
  );

  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [myScores, setMyScores] = useState<Record<string, JobScore | undefined>>({}); // { [jobId]: { score, reason } }
  const [hasResume, setHasResume] = useState<boolean | null>(null); // null = not known yet
  // Only jobs related to this user are listed (see lib/jobRelevance.ts).
  const jobTypes = useJobTypes(user?.uid);
  const relevance = useMemo(() => ({ needsSponsorship: standingFor(userMeta) }), [userMeta]);
  const [loading, setLoading] = useState(true);

  const [titleSearch, setTitleSearch] = useState(() => searchParams.get("title") || "");
  const [companySearch, setCompanySearch] = useState("");
  const [stateFilter, setStateFilter] = useState(() => searchParams.get("state") || "");
  const [timeframe, setTimeframe] = useState(() => searchParams.get("t") || "1h");
  const [isFilterExpanded, setIsFilterExpanded] = useState(false);

  // Keep the URL in sync with shareable filter state, once the filters have been still for a moment. (Written on
  // every change, it was rewritten on every key typed in the title box, and each rewrite is a route change to
  // Next.js: the page rendered again and a page_view was sent to analytics for every letter.)
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = new URLSearchParams();
      if (selectedKeys.length) next.set("companies", selectedKeys.join(","));
      if (titleSearch.trim()) next.set("title", titleSearch.trim());
      if (stateFilter) next.set("state", stateFilter);
      if (timeframe && timeframe !== "1h") next.set("t", timeframe);
      // Next.js syncs history.replaceState into useSearchParams/usePathname without
      // a server round trip (the old react-router setSearchParams(next, { replace: true })).
      const qs = next.toString();
      if (qs === window.location.search.replace(/^\?/, "")) return;
      window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    }, 400);
    return () => clearTimeout(timer);
  }, [selectedKeys, titleSearch, stateFilter, timeframe]);

  // Tailored Resume State
  const [trState, setTrState] = useState<ResumePopupState>({ isOpen: false, job: null, loading: false, data: null, error: "" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stats = await getCompanyStats();
        const list = Object.entries((stats.companies || {}) as Record<string, CompanyStat>)
          .map(([key, val]): CompanyOption => ({ id: key, companyKey: key, companyName: val.name, jobCount: val.count }))
          .sort((a, b) => a.companyName.localeCompare(b.companyName));
        if (!cancelled) setCompanies(list);
      } catch (e) {
        console.error("Load companies error:", e);
      }
    })();
    return () => { cancelled = true; };
  }, [user.uid, getCompanyStats]);

  // ─── Job enrichment shared by both data sources ────────────────────────
  // `data` still carries its own id (the same one), which the spread below keeps.
  const enrichJob = useCallback((data: Omit<StoredJob, "id"> & { id?: string }, id: string): JobRow => {
    const locationNameToken = Array.isArray(data.locationTokens)
      ? data.locationTokens.map(t => typeof t === "string" ? t : (t?.name || t?.city || "")).filter(Boolean).join("; ")
      : "";
    // No location listed stays empty (it used to show as "Remote", which it may not be).
    const locationName = data.locationName || locationNameToken || "";
    const companyName = data.companyName || "Unknown";
    const stateCodes =
      Array.isArray(data.stateCodes) && data.stateCodes.length > 0
        ? data.stateCodes
        : extractStateCodesFromLocationTokens(data.locationTokens || locationName);
    const updatedShort = hasToDate(data.sourceUpdatedTs)
      ? shortAgoFromDate(data.sourceUpdatedTs.toDate())
      : "N/A";
    return {
      id,
      ...data,
      companyName,
      locationName,
      stateCodes,
      absolute_url: openUrlFor(data.source, id, data.jobUrl || data.applyUrl || ""),
      firstSeenAt: data.firstSeenAt || data.fetchedAt || null,
      _updatedShort: updatedShort,
    };
  }, []);

  // ─── Single data source for all timeframes: aggregation docs.
  //     Cost per session: 1 read for the initial load + 1 per backend rebuild.
  //     - timeframe === "all" → /users/{ADMIN_UID}/aggregations/allJobs
  //         (lean projection, up to ALL_JOBS_LIMIT ≈ 1500 jobs)
  //         Falls back to recentJobs if allJobs hasn't been built yet.
  //     - all other timeframes → /users/{ADMIN_UID}/aggregations/recentJobs
  //         (full projection, up to RECENT_JOBS_LIMIT = 500 jobs)
  //     Both docs are maintained by Cloud Functions: scoreNewJobsForUser,
  //     syncUserRecentJobs, and dailyAggregationReconciliation all rebuild them.
  // Not while the tab is hidden: the lists are rewritten every minute, and a tab left in the background downloaded
  // each rewrite (about 1 MB) for nobody (hooks/usePageVisible).
  const visible = usePageVisible();
  const loadedFor = useRef("");
  useEffect(() => {
    if (!visible) return undefined;
    // The loading rows only for a list not shown yet (a first load, another time frame), not on coming back to the tab.
    if (loadedFor.current !== timeframe) setLoading(true);
    loadedFor.current = timeframe;
    const primaryDocId = timeframe === "all" ? "allJobs" : "recentJobs";
    const fallbackDocId = timeframe === "all" ? "recentJobs" : null;

    let unsubFallback: Unsubscribe | null = null;

    const subscribeToFallback = () => {
      if (!fallbackDocId || unsubFallback) return;
      const fbRef = doc(db, "users", ADMIN_UID, "aggregations", fallbackDocId);
      unsubFallback = onSnapshot(
        fbRef,
        (snap) => {
          const data = snap.exists() ? snap.data() : null;
          const list: StoredJob[] = Array.isArray(data?.jobs) ? data.jobs : [];
          setJobs(list.map((j) => enrichJob(j, j.id)));
          setLoading(false);
        },
        (err) => {
          console.error(`${fallbackDocId} fallback snapshot error:`, err);
          setLoading(false);
        }
      );
    };

    const ref = doc(db, "users", ADMIN_UID, "aggregations", primaryDocId);
    const unsubPrimary = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          if (fallbackDocId) {
            subscribeToFallback();
          } else {
            setJobs([]);
            setLoading(false);
          }
          return;
        }
        const data = snap.data();
        const list: StoredJob[] = Array.isArray(data.jobs) ? data.jobs : [];
        setJobs(list.map((j) => enrichJob(j, j.id)));
        setLoading(false);
      },
      (err) => {
        console.error(`${primaryDocId} snapshot error:`, err);
        showToast("Error loading jobs.", "error");
        setLoading(false);
      }
    );
    return () => {
      unsubPrimary();
      if (unsubFallback) unsubFallback();
    };
  }, [timeframe, enrichJob, showToast, visible]);

  // ─── Per-user AI scores ──────────────────────────────────────────────
  //  Subscribes to /users/{currentUser.uid}/aggregations/myJobScores, a single
  //  doc holding a map of jobId → { score, reason } for THIS user only.
  //  Cost: 1 read per session + 1 per backend rebuild (after scoring).
  //  Non-admin users with AI disabled simply get an empty doc.
  useEffect(() => {
    if (!user?.uid || !visible) return undefined;
    const ref = doc(db, "users", user.uid, "aggregations", "myJobScores");
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          setMyScores({});
          return;
        }
        const data = snap.data();
        setMyScores(data && typeof data.scores === "object" ? data.scores : {});
      },
      (err) => {
        console.warn("myJobScores snapshot error:", err);
        setMyScores({});
      }
    );
    return () => unsub();
  }, [user?.uid, visible]);

  // Jobs already submitted (users/{uid}/applications, status "submitted"):
  // gone from the page, so it lists only what is still to apply to. Matched
  // like the auto-apply queue: by job id, else by company + title.
  // From the application summaries (hooks/useApplicationIndex), not every full record: this page downloaded all
  // 4,010 submitted applications with their answers just to know which jobs they were (2026-12-10).
  const appRows = useApplicationIndex(user?.uid);
  const applied = useMemo<AppliedJobs>(() => {
    const ids = new Set<string>();
    const roles = new Set<string>();
    const posts = new Set<string>();
    for (const a of appRows || []) {
      if (a.status !== "submitted") continue;
      if (a.jobId) ids.add(String(a.jobId));
      if (a.source && a.postingId) posts.add(`${String(a.source).toLowerCase().replace("ashbyhq", "ashby")}|${String(a.postingId).toLowerCase()}`);
      const rk = roleKey(a.companyName, a.jobTitle || (a.title as string | undefined));
      if (rk) roles.add(rk);
    }
    return { ids, roles, posts };
  }, [appRows]);

  // Whether this user has a resume yet — scores are measured against it.
  useEffect(() => {
    if (!user?.uid) return undefined;
    return onSnapshot(
      doc(db, "users", user.uid, "resume", "profile"),
      (snap) => setHasResume(snap.exists()),
      () => setHasResume(null)
    );
  }, [user?.uid]);

  const handleGenerateResume = async (e: React.SyntheticEvent | null, job: JobRow, force = false) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    setTrState({ isOpen: true, job, loading: true, data: null, error: "" });
    const startedAt = Date.now();
    track("tailored_resume_requested", { source: job.source, company: job.companyName, force });
    try {
      // `headers` is not an option the Firebase SDK types know (see lib/resumeDownloads); kept as written.
      const options = { headers: { "X-Session-Token": localStorage.getItem("jw_session_token") || "" } } as HttpsCallableOptions;
      const fn = httpsCallable<{ jobId: string; force: boolean }, TailoredResumeResult | null>(functions, "generateTailoredResume", options);
      const res = await fn({ jobId: job.id, force });
      if (!res.data?.resume) throw new Error("No resume returned");
      track("tailored_resume_generated", {
        source: job.source,
        duration_ms: Date.now() - startedAt,
        cached: !!res.data.cached,
        coverage: res.data.matchReport?.coveragePct ?? null,
      });
      setTrState({ isOpen: true, job, loading: false, data: res.data, error: "" });
    } catch (err) {
      console.error("Tailored resume error:", err);
      const message = (err as { message?: string }).message;
      const cleanMsg = message ? message.replace(/\[.*\]\s*/, "") : "Failed to generate";
      track("tailored_resume_failed", { reason: cleanMsg?.slice(0, 80) });
      setTrState({ isOpen: true, job, loading: false, data: null, error: cleanMsg });
    }
  };

  // ── Tailored resume downloads (same files as the Profile page's Download) ──
  const resumeContact = () => contactFromUser(user, userMeta);
  const resumeFileBase = () => {
    const fullName = trState.data?.resume?.header?.name || userMeta?.fullName || user?.displayName || "Resume";
    return `${trState.job?.companyName || "Company"} - ${titleCase(trState.job?.title) || "Role"} - ${fullName} - Resume`;
  };
  const handleDownloadResume = async (format: "pdf" | "tex") => {
    const resume = trState.data?.resume;
    if (!resume) return;
    let renderer: string = "tex";
    if (format === "tex") downloadResumeTex(resume, resumeContact(), resumeFileBase());
    else {
      // The local PDF fallback loads its drawing code on demand; say so if that fails.
      try { renderer = await downloadResumePdf(resume, resumeContact(), resumeFileBase()); }
      catch { showToast("Could not create the PDF. Check your connection and try again.", "error"); return; }
    }
    track("tailored_resume_downloaded", { company: trState.job?.companyName, format, renderer });
  };

  const toggleCompany = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const filteredCompanies = useMemo(() => {
    const term = companySearch.trim().toLowerCase();
    if (!term) return companies;
    return companies.filter((c) => (c.companyName || "").toLowerCase().includes(term));
  }, [companies, companySearch]);
  // Companies the person hid (settings/preferences.excludedCompanies): gone
  // from this page and from the extension's auto-apply queue.
  const hiddenCompanies = useMemo(() => (Array.isArray(preferences.excludedCompanies) ? preferences.excludedCompanies : []), [preferences.excludedCompanies]);
  const hideCompany = async (e: React.SyntheticEvent | null, companyName: string) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (!companyName || !window.confirm(`Hide all ${companyName} jobs? They also leave auto-apply. You can unhide them at the top of this page.`)) return;
    await setDoc(doc(db, "users", user.uid, "settings", "preferences"), { excludedCompanies: arrayUnion(companyName) }, { merge: true });
    showToast(`${companyName} jobs hidden.`, "success");
    track("company_hidden", { company: companyName });
  };
  const unhideCompany = async (companyName: string) => {
    await setDoc(doc(db, "users", user.uid, "settings", "preferences"), { excludedCompanies: arrayRemove(companyName) }, { merge: true });
    showToast(`${companyName} jobs are back.`, "success");
  };
  const filteredJobs = useMemo(() => {
    const titleTerm = titleSearch.trim().toLowerCase();
    const isHidden = companyExcluder(hiddenCompanies);
    const companyKeySet = selectedKeys.length > 0 ? new Set<string | undefined>(selectedKeys) : null;
    const thresholdMs = (() => {
      if (timeframe === "all") return null;
      const hoursMap: Record<string, number> = { "24h": 24, "12h": 12, "6h": 6, "1h": 1 };
      const h = hoursMap[timeframe];
      // eslint-disable-next-line react-hooks/purity -- the cutoff is taken when the list is recomputed, as before
      return h ? Date.now() - h * 60 * 60 * 1000 : null;
    })();

    const filtered = jobs.filter((j) => {
      if (isHidden(j.companyName)) return false;
      if (applied.ids.has(String(j.id)) || applied.posts.has(postOf(j.source, j.id)) || applied.roles.has(roleKey(j.companyName, j.title))) return false;
      if (titleTerm && !j.title?.toLowerCase().includes(titleTerm)) return false;

      if (companyKeySet && !companyKeySet.has(j.companyKey)) return false;

      if (thresholdMs !== null) {
        const ts = hasToDate(j.sourceUpdatedTs) ? j.sourceUpdatedTs.toDate().getTime() : 0;
        if (!ts || ts < thresholdMs) return false;
      }

      if (stateFilter) {
        if (Array.isArray(j.stateCodes)) {
          if (!j.stateCodes.includes(stateFilter)) return false;
        } else {
          const location = (j.locationName || "").trim().toUpperCase();
          const stateRegex = new RegExp(`(?:^|[^A-Z])${stateFilter}(?:$|[^A-Z])`);
          if (!stateRegex.test(location)) return false;
        }
      }

      return true;
    });

    // Merge in the current user's personal AI scores from myJobScores. Jobs
    // without a personal score render as "unscored" (which is correct for
    // any user who hasn't enabled AI / hasn't been backfilled).
    const merged = filtered
      .filter((j) => isRelatedJob(j, myScores[j.id], jobTypes, relevance))
      .map((j): JobRow => {
        const s = myScores[j.id];
        if (!s) return j;
        return { ...j, relevanceScore: s.score, scoreReason: s.reason, scoreMethod: s.m === "r" ? "rule" : "ai", stretch: s.s === 1 || /^Stretch:/.test(s.reason || "") };
      });

    return merged.sort((a, b) => (b.relevanceScore ?? -1) - (a.relevanceScore ?? -1));
  }, [jobs, myScores, titleSearch, stateFilter, selectedKeys, timeframe, jobTypes, relevance, hiddenCompanies, applied]);

  // The list is drawn 60 rows at a time, more as the page is scrolled (hooks/useShownCount); it starts again from
  // the top when a filter changes. The counts in the header are still of the whole list.
  const { count: shownCount, more: moreRows, sentinel: moreRowsMarker } = useShownCount(
    filteredJobs.length,
    `${timeframe}|${titleSearch}|${stateFilter}|${selectedKeys.join(",")}`,
  );

  const aiOn = preferences?.aiScoringEnabled !== false && userMeta?.aiAccess !== false;
  // Wait for the user's job types too, so unrelated jobs never flash in.
  const listLoading = loading || jobTypes === null;

  const renderJobItem = (job: JobRow) => {
    const updatedShort = job._updatedShort || "N/A";
    const score = job.relevanceScore;
    const hasScore = typeof score === "number";
    // No score compares false against every tier below, like the -1 here.
    const tierScore = hasScore ? score : -1;

    // The tier sets the shade of the score's dot and of its label only, in ink and greys: no background floods, no
    // colours.
    const tier =
      tierScore >= 80 ? { dot: "bg-gray-900", label: "Strong Match", textCls: "text-gray-900" }
        : tierScore >= 60 ? { dot: "bg-gray-600", label: "Good Match", textCls: "text-gray-900" }
          : tierScore >= 40 ? { dot: "bg-gray-400", label: "Partial Match", textCls: "text-gray-500" }
            : { dot: "bg-gray-300", label: "Weak Match", textCls: "text-gray-400" };

    const scoreChip = (describedBy?: string) => (
      <span aria-describedby={describedBy} className={cn("inline-flex items-center gap-1.5", job.scoreReason && "cursor-help")}>
        {/* Score chip: square, a hairline, the figure in mono (as the kit's Badge). */}
        <span className="inline-flex items-center gap-1 border border-gray-900/10 px-1.5 py-0.5 font-mono text-xs text-gray-900 transition-colors duration-120 ease-out group-hover/tip:border-gray-900/30">
          <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tier.dot)} />
          {score}
        </span>
        {/* Label */}
        <span className={cn("font-mono text-xs uppercase tracking-widest", tier.textCls)}>{tier.label}</span>
        {/* Asks a few more years than the resume shows (2-4): shown, labelled. */}
        {job.stretch && <span className="font-mono text-xs uppercase tracking-widest text-gray-900">Stretch</span>}
      </span>
    );

    const scoreBadge = (hasScore && preferences?.aiScoringEnabled && userMeta?.aiAccess !== false) ? (
      job.scoreReason ? (
        // The reason for the score opens above it on hover.
        <Tooltip
          side="top"
          align="start"
          content={
            <>
              <span className="mb-1 block font-mono text-xs uppercase tracking-widest text-page/60">{job.scoreMethod === "rule" ? "Quick estimate" : "AI Analysis"}</span>
              {job.scoreReason}
            </>
          }
        >
          {(id) => scoreChip(id)}
        </Tooltip>
      ) : scoreChip()
    ) : null;

    return (
      // Plain row (no onClick): it holds its own link and buttons, which a row-wide button cannot.
      <ListRow key={job.id} className="transition-colors duration-120 ease-out hover:bg-gray-900/[0.02]">
        <a
          href={job.absolute_url || "#"}
          target="_blank"
          rel="noreferrer"
          onClick={() => track("job_opened", { source: job.source, company: job.companyName, has_score: job.relevanceScore != null })}
          className="min-w-0 flex-1"
        >
          <div className="mb-1.5 flex min-w-0 items-center gap-2">
            <span className={cn(eyebrowCls, "shrink-0")}>{job.companyName || "Unknown"}</span>
            <span aria-hidden className="text-gray-300">·</span>
            <span className="min-w-0 truncate text-xs text-gray-500">
              {job.locationName || "Location not listed"}
              {job.isRemote && !/remote/i.test(job.locationName || "") && <span className="ml-1 text-gray-900">(Remote)</span>}
            </span>
          </div>

          <h3 className="truncate text-base/6 font-medium text-gray-900">{titleCase(job.title)}</h3>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-xs/5 text-gray-500">Discovered {timeAgoFromFirestore(job.firstSeenAt)}</span>
            {scoreBadge}
          </div>
        </a>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {/* Hiding a company takes its jobs off this page and out of auto-apply: red on hover, as a destructive action. */}
          <button
            type="button"
            onClick={(e) => hideCompany(e, job.companyName)}
            className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-full border border-gray-900/15 px-4 text-sm font-medium text-gray-900/70 transition-[color,background-color,border-color] duration-120 ease-out hover:border-red-600/30 hover:bg-red-600/5 hover:text-red-700 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-gray-900/50"
            title={`Hide all ${job.companyName || "this company's"} jobs, here and in auto-apply`}
          >
            Hide
          </button>
          {preferences?.aiScoringEnabled && userMeta?.aiAccess !== false && (
            <ActionButton size="sm" onClick={(e) => handleGenerateResume(e, job)} title="Make a version of your resume for this job">
              Resume
            </ActionButton>
          )}
          <div className="hidden min-w-[70px] flex-col items-end sm:flex">
            <span className={eyebrowCls}>Updated</span>
            <span className="text-sm/5 font-medium text-gray-900">{updatedShort}</span>
          </div>
        </div>
      </ListRow>
    );
  };

  // Rows as renderJobItem draws them (company line, title, tags; the buttons on the right), while the list loads.
  const skeletonRows = Array.from({ length: 6 }, (_, i) => <li key={i}><JobRowSkeleton right={1} list /></li>);

  const scoredCount = filteredJobs.filter((j) => typeof j.relevanceScore === "number").length;
  const feedEnded = !loading && jobs.length > 0 && !moreRows;

  return (
    <Page
      heading="Opportunities"
      subheading={selectedKeys.length === 0 ? "Viewing all companies" : `Filtering ${selectedKeys.length} company(ies)`}
      actions={<SegmentedControl label="Posted within" size="sm" value={timeframe} onChange={setTimeframe} options={TIMEFRAMES} />}
      intro={
        hiddenCompanies.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={eyebrowCls}>Hidden</span>
            {hiddenCompanies.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => unhideCompany(c)}
                data-icon-motion="close"
                className="inline-flex items-center gap-1 border border-gray-900/10 px-2 py-0.5 font-mono text-xs text-gray-900/70 transition-colors duration-120 ease-out hover:border-gray-900/30 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900"
                title={`Show ${c} jobs again`}
              >
                {c} <X aria-hidden className="motion-icon size-3" />
              </button>
            ))}
          </div>
        ) : null
      }
    >
      {/* The filters: one card, the search fields on top, the state and company pickers under a hairline when open. */}
      <section aria-label="Filters" className={cn(cardSurfaceCls, "p-4 sm:p-6")}>
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-end">
          <div className="w-full flex-1">
            <label htmlFor="jobs-title-search" className={`${labelCls} mb-2`}>
              Job title
            </label>
            <SearchInput
              id="jobs-title-search"
              placeholder="e.g. Software Engineer"
              value={titleSearch}
              onChange={(e) => setTitleSearch(e.target.value)}
            />
          </div>

          <div className="w-full flex-1">
            <label htmlFor="jobs-company-search" className={`${labelCls} mb-2`}>
              Company
            </label>
            <SearchInput
              id="jobs-company-search"
              placeholder="e.g. NVIDIA (Tab to complete)"
              value={companySearch}
              onChange={(e) => setCompanySearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Tab" && companySearch.trim() && filteredCompanies.length > 0) {
                  e.preventDefault();
                  setCompanySearch(filteredCompanies[0].companyName || "");
                } else if (e.key === "Enter" && companySearch.trim() && filteredCompanies.length > 0) {
                  e.preventDefault();
                  toggleCompany(filteredCompanies[0].id);
                  setCompanySearch("");
                }
              }}
            />
          </div>

          <IconButton
            label={isFilterExpanded ? "Hide filters" : "Show filters"}
            size="lg"
            variant="outline"
            active={isFilterExpanded}
            aria-expanded={isFilterExpanded}
            aria-controls="jobs-filters"
            onClick={() => setIsFilterExpanded(!isFilterExpanded)}
            className="mt-2 sm:mt-0"
            icon={
              <svg aria-hidden viewBox="0 0 20 20" fill="currentColor">
                <path d="M2.628 1.601C5.028 1.206 7.49 1 10 1s4.973.206 7.372.601a.75.75 0 0 1 .628.74v2.288a2.25 2.25 0 0 1-.659 1.59l-4.682 4.683a2.25 2.25 0 0 0-.659 1.59v3.037c0 .684-.31 1.33-.844 1.757l-1.937 1.55A.75.75 0 0 1 8 18.25v-5.757a2.25 2.25 0 0 0-.659-1.591L2.659 6.22A2.25 2.25 0 0 1 2 4.629V2.34a.75.75 0 0 1 .628-.74Z" />
              </svg>
            }
          />
        </div>

        <div className={cn("mt-4 flex justify-start border-t pt-3 sm:mt-3 sm:justify-end sm:border-0 sm:pt-0", cardDividerCls)}>
          <ActionButton
            variant="link"
            onClick={() => {
              setTitleSearch("");
              setCompanySearch("");
              setStateFilter("");
              setTimeframe("1h");
              setSelectedKeys([]);
            }}
          >
            Reset All Filters
          </ActionButton>
        </div>

        <AnimatePresence>
          {isFilterExpanded && (
            <motion.div
              id="jobs-filters"
              // A panel: fades in and settles 4px over 280ms (transform and opacity only: the height is not animated,
              // so the page below moves at once); leaves quicker than it came.
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0, transition: panelIn }}
              exit={{ opacity: 0, transition: panelOut }}
              className={cn("mt-4 divide-y border-t sm:mt-6", cardDivideCls, cardDividerCls)}
            >
              <div className="space-y-3 py-6">
                <div className="flex items-center gap-2">
                  <p id="jobs-state-label" className={eyebrowCls}>Filter by State</p>
                  <Badge>{US_STATES.length}</Badge>
                </div>

                {/* One row that scrolls sideways; the chosen state is kept in view. */}
                <div role="group" aria-labelledby="jobs-state-label">
                  <ScrollRow rowClassName="gap-2" current={stateFilter || "all"}>
                    <ToggleChip
                      pressed={stateFilter === ""}
                      aria-current={stateFilter === "" ? "true" : undefined}
                      onClick={() => setStateFilter("")}
                      className="whitespace-nowrap"
                    >
                      All States
                    </ToggleChip>
                    {US_STATES.map((s) => (
                      <ToggleChip
                        key={s.code}
                        pressed={stateFilter === s.code}
                        aria-current={stateFilter === s.code ? "true" : undefined}
                        onClick={() => setStateFilter(s.code)}
                        className="whitespace-nowrap"
                      >
                        {s.code} - {s.name}
                      </ToggleChip>
                    ))}
                  </ScrollRow>
                </div>
              </div>

              <div className="space-y-3 pt-6">
                <div className="flex items-center gap-2">
                  <p id="jobs-companies-label" className={eyebrowCls}>Companies with open jobs (A-Z)</p>
                  <Badge>{companies.length}</Badge>
                  {companySearch && <Badge>{filteredCompanies.length} matches</Badge>}
                </div>

                {selectedKeys.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedKeys.map((key) => {
                      const comp = companies.find((c) => c.id === key);
                      const label = comp?.companyName || key;
                      return (
                        <ToggleChip key={key} pressed onClick={() => toggleCompany(key)} data-icon-motion="close" className="gap-2 whitespace-nowrap">
                          {label}
                          <X aria-hidden className="motion-icon size-3.5" />
                        </ToggleChip>
                      );
                    })}
                    <ActionButton variant="ghost" size="sm" onClick={() => setSelectedKeys([])}>
                      Clear all
                    </ActionButton>
                  </div>
                )}

                <div role="group" aria-labelledby="jobs-companies-label">
                  <ScrollRow rowClassName="gap-2">
                    <ToggleChip
                      pressed={selectedKeys.length === 0 && !companySearch}
                      onClick={() => { setSelectedKeys([]); setCompanySearch(""); }}
                      className="whitespace-nowrap"
                    >
                      All Companies
                    </ToggleChip>
                    {filteredCompanies.map((c) => (
                      <ToggleChip key={c.id} pressed={selectedKeys.includes(c.id)} onClick={() => toggleCompany(c.id)} className="whitespace-nowrap">
                        {c.companyName || "Unknown"}
                      </ToggleChip>
                    ))}
                  </ScrollRow>
                </div>

              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <div>
        <ListCard
          title={
            <>
              Matched Roles
              {!listLoading && (
                <span className="ml-2 font-normal text-gray-500">
                  ({scoredCount} scored / {filteredJobs.length} total)
                </span>
              )}
            </>
          }
          description={
            !listLoading && aiOn && hasResume === false ? (
              <>
                Add your resume to see how well each job fits you.{" "}
                <Link href="/profile" className="font-medium text-gray-900 underline-offset-4 hover:underline">Go to Profile</Link>
              </>
            ) : undefined
          }
          action={
            <span className="flex h-7 items-center gap-2">
              <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
              <span className={eyebrowCls}>Live Feed</span>
            </span>
          }
          empty={<EmptyState className="min-h-96" title="No positions found" description="Adjust filters to see more roles." />}
          // The strip is always there (the same height, empty until the whole list is drawn), so the card does not
          // change height when the last rows arrive.
          footer={!listLoading && filteredJobs.length > 0 ? <span className={cn(eyebrowCls, "block h-4 w-full text-center")}>{feedEnded ? "End of Feed" : null}</span> : undefined}
        >
          {listLoading ? skeletonRows : filteredJobs.length === 0 ? null : filteredJobs.slice(0, shownCount).map((job) => renderJobItem(job))}
        </ListCard>
        {/* Under the card, so under the last row drawn: the next rows are added when this comes near the window. */}
        {!listLoading && moreRows && <div ref={moreRowsMarker} aria-hidden className="h-px" />}
      </div>

      {/* Tailored Resume Modal */}
      <TailoredResumeModal
        state={trState}
        contact={resumeContact()}
        onClose={() => setTrState((st) => ({ ...st, isOpen: false }))}
        onRetry={() => { if (trState.job) handleGenerateResume(null, trState.job, true); }}
        onDownloadPdf={() => handleDownloadResume("pdf")}
        onDownloadTex={() => handleDownloadResume("tex")}
      />
    </Page>
  );
}
