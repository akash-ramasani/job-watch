"use client";

import { JobRowSkeleton } from "../components/kit";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { arrayRemove, arrayUnion, doc, onSnapshot, setDoc, type Unsubscribe } from "firebase/firestore";
import { AnimatePresence, motion } from "framer-motion";
import { menuIn, menuOut } from "../lib/motion";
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
import { SearchInput, labelCls } from "../components/kit";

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

    // Tier determines the score chip color only — no background floods
    const tier =
      tierScore >= 80 ? { dot: "bg-navy", label: "Strong Match", textCls: "text-neutral-900" }
        : tierScore >= 60 ? { dot: "bg-glacier", label: "Good Match", textCls: "text-neutral-900" }
          : tierScore >= 40 ? { dot: "bg-gray-400", label: "Partial Match", textCls: "text-gray-500" }
            : { dot: "bg-gray-300", label: "Weak Match", textCls: "text-gray-400" };

    const scoreBadge = (hasScore && preferences?.aiScoringEnabled && userMeta?.aiAccess !== false) ? (
      <span className="relative group/score inline-flex items-center gap-1.5 cursor-help">
        {/* Score chip */}
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-gray-100 ring-1 ring-gray-200 text-[10px] font-bold font-mono text-gray-700 transition-colors group-hover/score:bg-neutral-100 group-hover/score:ring-neutral-200 group-hover/score:text-neutral-900">
          <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${tier.dot}`} />
          {score}
        </span>
        {/* Label */}
        <span className={`text-[10px] font-bold uppercase tracking-widest ${tier.textCls}`}>
          {tier.label}
        </span>
        {/* Asks a few more years than the resume shows (2-4): shown, labelled. */}
        {job.stretch && (
          <span className="text-[10px] font-bold uppercase tracking-widest text-amber-600">Stretch</span>
        )}

        {/* AI reason tooltip — shows on hover */}
        {job.scoreReason && (
          <span className="pointer-events-none absolute bottom-full left-0 mb-2 z-50 w-56 opacity-0 group-hover/score:opacity-100 transition-opacity duration-120 ease-out">
            <span className="block rounded-lg bg-gray-900 px-3 py-2 text-[11px] leading-relaxed text-white shadow-xl ring-1 ring-white/10">
              <span className="block text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">{job.scoreMethod === "rule" ? "Quick estimate" : "AI Analysis"}</span>
              {job.scoreReason}
            </span>
            {/* Arrow */}
            <span className="block w-2 h-2 bg-gray-900 rotate-45 ml-3 -mt-1" />
          </span>
        )}
      </span>
    ) : null;

    return (
      <li
        key={job.id}
        className="group relative px-6 py-5 hover:bg-gray-50/80 transition-colors duration-120 ease-out border-l-4 border-transparent hover:border-neutral-900"
      >
        <div className="absolute top-0 left-0 right-0 h-[1px] bg-amber-500 opacity-0 group-hover:opacity-100 transition-opacity" />

        <div className="flex items-center justify-between gap-4">
          <a
            href={job.absolute_url || "#"}
            target="_blank"
            rel="noreferrer"
            onClick={() => track("job_opened", { source: job.source, company: job.companyName, has_score: job.relevanceScore != null })}
            className="min-w-0 flex-1"
          >
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-xs font-bold text-neutral-900 uppercase tracking-tight">
                {job.companyName || "Unknown"}
              </span>
              <span className="text-gray-300">|</span>
              <span className="text-xs text-gray-500 font-medium truncate">
                {job.locationName || "Location not listed"}
                {job.isRemote && !/remote/i.test(job.locationName || "") && <span className="ml-1 text-glacier font-bold">(Remote)</span>}
              </span>
            </div>

            <h3 className="text-base font-semibold text-gray-900 group-hover:text-neutral-900 transition-colors truncate">
              {titleCase(job.title)}
            </h3>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 overflow-visible">
              <span className="text-xs text-gray-400">Discovered {timeAgoFromFirestore(job.firstSeenAt)}</span>
              {scoreBadge}
            </div>
          </a>

          <div className="flex items-center gap-4 flex-shrink-0 z-10">
            <button
              onClick={(e) => hideCompany(e, job.companyName)}
              className="px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest text-gray-500 bg-white ring-1 ring-gray-200 hover:text-red-600 hover:ring-red-200 hover:bg-red-50 transition-colors"
              title={`Hide all ${job.companyName || "this company's"} jobs, here and in auto-apply`}
            >
              Hide
            </button>
            {preferences?.aiScoringEnabled && userMeta?.aiAccess !== false && (
              <>
                <button
                  onClick={(e) => handleGenerateResume(e, job)}
                  className="px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest text-white bg-neutral-900 hover:bg-neutral-700 shadow-sm transition-colors"
                  title="Make a version of your resume for this job"
                >
                  Resume
                </button>
              </>
            )}
            <div className="hidden sm:flex flex-col items-end min-w-[70px]">
              <span className="text-[10px] font-black text-gray-300 group-hover:text-neutral-200 uppercase tracking-tighter transition-colors">
                Updated
              </span>
              <span className="text-sm font-bold text-gray-900">{updatedShort}</span>
            </div>
          </div>
        </div>
      </li>
    );
  };

  // A row as renderJobItem draws it (company line, title, tags; the buttons on the right).
  const renderSkeleton = () => <div className="border-b border-gray-100"><JobRowSkeleton right={1} /></div>;

  return (
    <div className="page-wrapper">

      <div className="page-header flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1>Opportunities</h1>
          <p>
            {selectedKeys.length === 0 ? "Viewing all companies" : `Filtering ${selectedKeys.length} company(ies)`}
          </p>
          {hiddenCompanies.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Hidden</span>
              {hiddenCompanies.map((c) => (
                <button
                  key={c}
                  onClick={() => unhideCompany(c)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-gray-100 ring-1 ring-gray-200 text-[11px] font-semibold text-gray-600 hover:bg-neutral-100 hover:text-neutral-600 hover:ring-neutral-200"
                  title={`Show ${c} jobs again`}
                >
                  {c} <span aria-hidden="true">×</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-center w-full md:w-auto overflow-hidden">
          <div className="inline-flex p-1 bg-gray-100 rounded-xl overflow-x-auto no-scrollbar scroll-smooth gap-0.5">
            {["all", "24h", "12h", "6h", "1h"].map((id) => (
              <button
                key={id}
                onClick={() => setTimeframe(id)}
                className={`px-4 py-1.5 text-[11px] font-bold rounded-lg transition-[color,background-color,box-shadow] duration-120 ease-out whitespace-nowrap min-w-fit ${timeframe === id ? "bg-white text-neutral-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                  }`}
              >
                {id === "all" ? "All Jobs" : `Last ${id}`}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="p-4 mb-6 bg-white rounded-xl ring-1 ring-gray-200 shadow-sm flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
          <div className="flex-1 w-full">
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

          <div className="flex-1 w-full">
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

          <div className="flex items-center gap-2 mt-2 sm:mt-0 w-full sm:w-auto">
            <button
              onClick={() => setIsFilterExpanded(!isFilterExpanded)}
              className={`size-[38px] flex-shrink-0 flex items-center justify-center rounded-xl border transition-colors duration-120 ease-out ${isFilterExpanded
                ? "bg-neutral-100 border-neutral-200 text-neutral-900 shadow-inner"
                : "bg-white border-gray-200 text-gray-400 hover:bg-gray-50"
                }`}
              aria-label={isFilterExpanded ? "Hide filters" : "Show filters"}
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="size-5 transition-transform duration-200 ease-out">
                <path d="M2.628 1.601C5.028 1.206 7.49 1 10 1s4.973.206 7.372.601a.75.75 0 0 1 .628.74v2.288a2.25 2.25 0 0 1-.659 1.59l-4.682 4.683a2.25 2.25 0 0 0-.659 1.59v3.037c0 .684-.31 1.33-.844 1.757l-1.937 1.55A.75.75 0 0 1 8 18.25v-5.757a2.25 2.25 0 0 0-.659-1.591L2.659 6.22A2.25 2.25 0 0 1 2 4.629V2.34a.75.75 0 0 1 .628-.74Z" />
              </svg>
            </button>
          </div>
        </div>

        <div className="flex justify-start sm:justify-end border-t border-gray-100 sm:border-0 pt-3 sm:pt-0">
          <button
            onClick={() => {
              setTitleSearch("");
              setCompanySearch("");
              setStateFilter("");
              setTimeframe("1h");
              setSelectedKeys([]);
            }}
            className="text-xs font-bold text-gray-400 hover:text-neutral-900 py-1"
          >
            Reset All Filters
          </button>
        </div>
      </div>

      <AnimatePresence>
        {isFilterExpanded && (
          <motion.div
            // Fades in and settles 4px (transform and opacity only: the height is not animated, so the page below moves
            // at once); leaves quicker than it came.
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0, transition: menuIn }}
            exit={{ opacity: 0, transition: menuOut }}
            className="overflow-hidden mb-8"
          >
            <div className="space-y-8 py-4 px-1">

              <div className="space-y-4">
                <div className="flex items-center gap-2 px-1">
                  <label className="caps-label text-gray-400 uppercase tracking-widest text-[10px] font-black">
                    Filter by State
                  </label>
                  <span className="bg-gray-100 text-gray-500 text-[10px] font-bold px-1.5 py-0.5 rounded-md">
                    {US_STATES.length}
                  </span>
                </div>

                <div className="flex w-full overflow-hidden">
                  <div className="inline-flex p-1 bg-gray-50 rounded-xl overflow-x-auto no-scrollbar scroll-smooth gap-1">
                    <button
                      onClick={() => setStateFilter("")}
                      className={`px-5 py-2.5 rounded-lg text-xs font-bold transition-[color,background-color,box-shadow] duration-120 ease-out whitespace-nowrap ${stateFilter === ""
                        ? "bg-white text-neutral-900 shadow-sm ring-1 ring-gray-200"
                        : "text-gray-500 hover:text-gray-700"
                        }`}
                    >
                      All States
                    </button>

                    {US_STATES.map((s) => (
                      <button
                        key={s.code}
                        onClick={() => setStateFilter(s.code)}
                        className={`px-5 py-2.5 rounded-lg text-xs font-bold transition-[color,background-color,box-shadow] duration-120 ease-out whitespace-nowrap ${stateFilter === s.code
                          ? "bg-neutral-900 text-white shadow-md shadow-neutral-200"
                          : "bg-white text-gray-500 ring-1 ring-inset ring-gray-200 hover:bg-gray-50"
                          }`}
                      >
                        {s.code} - {s.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-center gap-2 px-1">
                  <label className="caps-label text-gray-400 uppercase tracking-widest text-[10px] font-black">
                    Companies with open jobs (A-Z)
                  </label>
                  <span className="bg-gray-100 text-gray-500 text-[10px] font-bold px-1.5 py-0.5 rounded-md">
                    {companies.length}
                  </span>
                  {companySearch && (
                    <span className="bg-neutral-100 text-neutral-900 text-[10px] font-bold px-1.5 py-0.5 rounded-md">
                      {filteredCompanies.length} matches
                    </span>
                  )}
                </div>

                {selectedKeys.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 px-1">
                    {selectedKeys.map((key) => {
                      const comp = companies.find((c) => c.id === key);
                      const label = comp?.companyName || key;
                      return (
                        <button
                          key={key}
                          onClick={() => toggleCompany(key)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-neutral-900 text-white hover:bg-neutral-700 transition-colors"
                        >
                          {label}
                          <svg className="w-3 h-3" viewBox="0 0 20 20" fill="currentColor">
                            <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                          </svg>
                        </button>
                      );
                    })}
                    <button
                      onClick={() => setSelectedKeys([])}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-gray-400 hover:text-red-500 transition-colors"
                    >
                      Clear all
                    </button>
                  </div>
                )}

                <div className="flex w-full overflow-hidden">
                  <div className="inline-flex p-1 bg-gray-50 rounded-xl overflow-x-auto no-scrollbar scroll-smooth gap-1">
                    <button
                      onClick={() => { setSelectedKeys([]); setCompanySearch(""); }}
                      className={`px-5 py-2.5 rounded-lg text-xs font-bold transition-[color,background-color,box-shadow] duration-120 ease-out whitespace-nowrap ${selectedKeys.length === 0 && !companySearch
                        ? "bg-white text-neutral-900 shadow-sm ring-1 ring-gray-200"
                        : "text-gray-500 hover:text-gray-700"
                        }`}
                    >
                      All Companies
                    </button>

                    {filteredCompanies.map((c) => {
                      const label = c.companyName || "Unknown";
                      return (
                        <button
                          key={c.id}
                          onClick={() => toggleCompany(c.id)}
                          className={`px-5 py-2.5 rounded-lg text-xs font-bold transition-[color,background-color,box-shadow] duration-120 ease-out whitespace-nowrap ${selectedKeys.includes(c.id)
                            ? "bg-neutral-900 text-white shadow-md shadow-neutral-200"
                            : "bg-white text-gray-500 ring-1 ring-inset ring-gray-200 hover:bg-gray-50"
                            }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedKeys.length > 10 && (
                  <div className="px-2 text-xs text-amber-600 font-semibold">
                    Firestore &quot;in&quot; filter supports max 10 companies at a time. Only first 10 are applied.
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="bg-white shadow-sm ring-1 ring-gray-200 rounded-2xl overflow-hidden flex flex-col min-h-[500px]">
        <div className="px-6 py-4 border-b bg-gray-50/50 border-gray-100 flex items-center justify-between">
          <div>
            <h3 className="text-[10px] font-black uppercase tracking-widest text-gray-600">
              Matched Roles{" "}
              {listLoading ? (
                ""
              ) : (
                <span className="ml-1 text-gray-400">
                  ({filteredJobs.filter((j) => typeof j.relevanceScore === "number").length} scored / {filteredJobs.length} total)
                </span>
              )}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></div>
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Live Feed</span>
          </div>
        </div>
        {!listLoading && aiOn && hasResume === false && (
          <div className="px-6 py-3 border-b border-gray-100 bg-neutral-100/60 text-sm text-gray-700">
            Add your resume to see how well each job fits you.{" "}
            <Link href="/profile" className="font-semibold text-neutral-900 hover:text-neutral-600">Go to Profile</Link>
          </div>
        )}
        {listLoading ? (
          <div className="flex-grow divide-y divide-gray-100">
            {Array.from({ length: 6 }).map((_, i) => (
              <React.Fragment key={i}>{renderSkeleton()}</React.Fragment>
            ))}
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="flex-grow flex flex-col items-center justify-center py-32 text-center bg-gray-50/10">
            <p className="text-sm font-semibold text-gray-900 tracking-tight">No positions found</p>
            <p className="text-xs text-gray-400 mt-1 max-w-[200px] leading-relaxed">Adjust filters to see more roles.</p>
          </div>
        ) : (
          <div className="flex-grow">
            <ul className="divide-y divide-gray-100">{filteredJobs.slice(0, shownCount).map((job) => renderJobItem(job))}</ul>
            {/* Under the last row drawn: the next rows are added when this comes near the window. */}
            {moreRows && <div ref={moreRowsMarker} aria-hidden className="h-px" />}
          </div>
        )}

        <div className="h-12 flex items-center justify-center border-t border-gray-50">
          {!loading && jobs.length > 0 && !moreRows && (
            <span className="text-[10px] font-black text-gray-200 uppercase tracking-widest">End of Feed</span>
          )}
        </div>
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
    </div>
  );
}
