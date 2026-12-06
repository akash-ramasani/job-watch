"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { arrayRemove, arrayUnion, collection, doc, onSnapshot, query, setDoc, where, type Unsubscribe } from "firebase/firestore";
import { EyeOff, FileText, RotateCcw, Search } from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { MultiSelector } from "@astryxdesign/core/MultiSelector";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { VStack } from "@astryxdesign/core/VStack";
import { httpsCallable, type HttpsCallableOptions } from "firebase/functions";
import { db, functions } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import { useDataCache } from "../contexts/DataCacheContext";
import { track } from "../lib/analytics";
import { contactFromUser, downloadResumePdf, downloadResumeTex } from "../lib/resumeDownloads";
import TailoredResumeModal from "../components/Resume/TailoredResumeModal";
import { isRelatedJob, useJobTypes, needsSponsorship } from "../lib/jobRelevance";
import { titleCase } from "../lib/titleCase";
import { companyExcluder } from "../lib/companyExclude";
import type { AuthUser, Preferences, UserMeta } from "../types";
import type { CompanyOption, CompanyStat, JobRow, JobScore, LocationToken, StoredJob } from "../types/jobs";
import type { TailoredResumeData, TailoredResumeState } from "../types/profile";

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
}

/** A Firestore Timestamp, or anything else that can hand back a Date. */
const hasToDate = (v: unknown): v is { toDate: () => Date } => Boolean((v as { toDate?: unknown } | null | undefined)?.toDate);

/** Same role at the same company (functions/lib/apply/ledger.cjs roleKeyOf, 2026-12-05):
 *  a team in parentheses counts ("Software Engineer (Backend)"), a location,
 *  work-mode, req-id or contract tag does not. Keep the two in step. */
const ROLE_TAG_PAREN = /remote|hybrid|on.?site|in.?office|office|\b(us|usa|u\.s\.a?|united states|north america|americas|canada|uk|united kingdom|emea|apac|latam|europe|eu|global|anywhere|worldwide|nationwide)\b|,|\d{3,}|\b(req|requisition|job|id|ref)\b|\b(san francisco|sf|bay area|new york|nyc|seattle|austin|boston|chicago|los angeles|la|denver|atlanta|dallas|houston|miami|portland|san diego|san jose|palo alto|mountain view|menlo park|sunnyvale|washington|dc|philadelphia|pittsburgh|toronto|vancouver|london|dublin|berlin|bangalore|bengaluru|hyderabad|singapore|sydney|tel aviv|remote first)\b|^[a-z]{2}$|\b(contract|temporary|temp|full.?time|part.?time|fte|w2|1099|c2c)\b/;
const roleKey = (company: unknown, title: unknown): string => {
  const n = (v: unknown): string => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const t = n(String(title || "").toLowerCase().replace(/\(([^()]*)\)/g, (m, inner: string) => (ROLE_TAG_PAREN.test(inner.trim()) ? " " : ` ${inner} `)));
  const c = n(String(company || "").replace(/\(.*?\)/g, " "));
  return c && t ? `${c}|${t}` : "";
};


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

/** A Firestore Timestamp as epoch milliseconds, for Timestamp; null when it has none. */
function millisFromFirestore(ts: unknown): number | null {
  if (!hasToDate(ts)) return null;
  const t = ts.toDate().getTime();
  return Number.isNaN(t) ? null : t;
}

const TIMEFRAMES = [
  { value: "all", label: "All jobs" },
  { value: "24h", label: "24h" },
  { value: "12h", label: "12h" },
  { value: "6h", label: "6h" },
  { value: "1h", label: "1h" },
];

const STATE_OPTIONS = [
  { value: "", label: "All states" },
  ...US_STATES.map((s) => ({ value: s.code, label: `${s.code} - ${s.name}` })),
];

/** Score tier: the token's color and the words that say the same thing. */
type TokenColor = "green" | "teal" | "gray" | "default";
function scoreTier(score: number): { label: string; color: TokenColor } {
  if (score >= 80) return { label: "Strong match", color: "green" };
  if (score >= 60) return { label: "Good match", color: "teal" };
  if (score >= 40) return { label: "Partial match", color: "default" };
  return { label: "Weak match", color: "gray" };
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
  // Only jobs related to this user are listed (see lib/jobRelevance.js).
  const jobTypes = useJobTypes(user?.uid);
  const relevance = useMemo(() => ({ needsSponsorship: needsSponsorship(userMeta) }), [userMeta]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [titleSearch, setTitleSearch] = useState(() => searchParams.get("title") || "");
  const [stateFilter, setStateFilter] = useState(() => searchParams.get("state") || "");
  const [timeframe, setTimeframe] = useState(() => searchParams.get("t") || "1h");

  // Keep the URL in sync with shareable filter state.
  useEffect(() => {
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
      absolute_url: data.jobUrl || data.applyUrl || "#",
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
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading flag for the subscription this effect starts
    setLoading(true);
    setLoadError("");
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
        setLoadError("Jobs could not be loaded. Check your connection and reload the page.");
        setLoading(false);
      }
    );
    return () => {
      unsubPrimary();
      if (unsubFallback) unsubFallback();
    };
  }, [timeframe, enrichJob, showToast]);

  // ─── Per-user AI scores ──────────────────────────────────────────────
  //  Subscribes to /users/{currentUser.uid}/aggregations/myJobScores, a single
  //  doc holding a map of jobId → { score, reason } for THIS user only.
  //  Cost: 1 read per session + 1 per backend rebuild (after scoring).
  //  Non-admin users with AI disabled simply get an empty doc.
  useEffect(() => {
    if (!user?.uid) return undefined;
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
  }, [user?.uid]);

  // Jobs already submitted (users/{uid}/applications, status "submitted"):
  // gone from the page, so it lists only what is still to apply to. Matched
  // like the auto-apply queue: by job id, else by company + title.
  const [applied, setApplied] = useState<AppliedJobs>({ ids: new Set(), roles: new Set() });
  useEffect(() => {
    if (!user?.uid) return undefined;
    return onSnapshot(
      query(collection(db, "users", user.uid, "applications"), where("status", "==", "submitted")),
      (snap) => {
        const ids = new Set<string>();
        const roles = new Set<string>();
        for (const d of snap.docs) {
          const a = d.data();
          if (a.jobId) ids.add(String(a.jobId));
          const rk = roleKey(a.companyName, a.jobTitle || a.title);
          if (rk) roles.add(rk);
        }
        setApplied({ ids, roles });
      },
      (err) => console.warn("applications snapshot error:", err)
    );
  }, [user?.uid]);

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

  // Company filter options; a key from the URL that is not in the list yet still shows.
  const companyOptions = useMemo(() => {
    const opts = companies.map((c) => ({ value: c.id, label: c.companyName || "Unknown" }));
    const known = new Set(opts.map((o) => o.value));
    for (const key of selectedKeys) if (!known.has(key)) opts.push({ value: key, label: key });
    return opts;
  }, [companies, selectedKeys]);
  const resetFilters = () => {
    setTitleSearch("");
    setStateFilter("");
    setTimeframe("1h");
    setSelectedKeys([]);
  };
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
      if (applied.ids.has(String(j.id)) || applied.roles.has(roleKey(j.companyName, j.title))) return false;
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

  const aiOn = preferences?.aiScoringEnabled !== false && userMeta?.aiAccess !== false;
  // Wait for the user's job types too, so unrelated jobs never flash in.
  const listLoading = loading || jobTypes === null;

  const showScores = Boolean(preferences?.aiScoringEnabled) && userMeta?.aiAccess !== false;
  const scoredCount = filteredJobs.filter((j) => typeof j.relevanceScore === "number").length;

  /** The match score: number and tier in words (color is never the only signal), reason on hover. */
  const renderScore = (job: JobRow) => {
    const score = job.relevanceScore;
    if (typeof score !== "number" || !showScores) return null;
    const tier = scoreTier(score);
    const method = job.scoreMethod === "rule" ? "Quick estimate" : "AI analysis";
    const token = (
      <Token
        size="sm"
        color={tier.color}
        label={`${score} · ${tier.label}`}
        description={job.scoreReason ? `${method}: ${job.scoreReason}` : undefined}
        className="tabular-nums"
      />
    );
    return (
      <HStack gap={1} vAlign="center" wrap="wrap">
        {job.scoreReason ? (
          <Tooltip
            content={
              <VStack gap={0.5}>
                <Text type="label">{method}</Text>
                <Text type="supporting" color="inherit">{job.scoreReason}</Text>
              </VStack>
            }
          >
            {token}
          </Tooltip>
        ) : token}
        {/* Asks a few more years than the resume shows (2-4): shown, labelled. */}
        {job.stretch && <Token size="sm" color="orange" label="Stretch" />}
      </HStack>
    );
  };

  const renderTime = (ms: number | null, format: "relative" | "relative_short", fallback = "N/A") =>
    ms === null ? <Text type="supporting" className="tabular-nums">{fallback}</Text> : <Timestamp value={ms} format={format} className="tabular-nums" />;

  const renderJobRow = (job: JobRow) => {
    const updatedMs = millisFromFirestore(job.sourceUpdatedTs);
    const discoveredMs = millisFromFirestore(job.firstSeenAt);
    const score = renderScore(job);
    return (
      <TableRow key={job.id}>
        <TableCell>
          <VStack gap={1}>
            <Text type="supporting">
              <Text type="supporting" weight="medium" color="primary">{job.companyName || "Unknown"}</Text>
              {" · "}
              {job.locationName || "Location not listed"}
              {job.isRemote && !/remote/i.test(job.locationName || "") && " (Remote)"}
            </Text>
            <Link
              href={job.absolute_url || "#"}
              isExternalLink
              color="primary"
              weight="semibold"
              onClick={() => track("job_opened", { source: job.source, company: job.companyName, has_score: job.relevanceScore != null })}
            >
              {titleCase(job.title)}
            </Link>
            {/* Below md the score and times sit under the title instead of in their own columns. */}
            <HStack gap={2} vAlign="center" wrap="wrap" className="md:hidden">
              {score}
              <Text type="supporting">
                Updated {updatedMs === null ? job._updatedShort || "N/A" : <Timestamp value={updatedMs} format="relative_short" className="tabular-nums" />}
              </Text>
            </HStack>
          </VStack>
        </TableCell>
        <TableCell className="hidden md:table-cell">{score ?? <Text type="supporting">Not scored</Text>}</TableCell>
        <TableCell className="hidden lg:table-cell">{renderTime(discoveredMs, "relative")}</TableCell>
        <TableCell className="hidden md:table-cell">{renderTime(updatedMs, "relative_short", job._updatedShort || "N/A")}</TableCell>
        <TableCell>
          <HStack gap={1} hAlign="end" wrap="wrap">
            <Button
              size="sm"
              variant="ghost"
              label="Hide"
              icon={<EyeOff size={16} aria-hidden />}
              tooltip={`Hide all ${job.companyName || "this company's"} jobs, here and in auto-apply`}
              onClick={(e) => hideCompany(e, job.companyName)}
            />
            {showScores && (
              <Button
                size="sm"
                variant="secondary"
                label="Resume"
                icon={<FileText size={16} aria-hidden />}
                tooltip="Make a version of your resume for this job"
                onClick={(e) => handleGenerateResume(e, job)}
              />
            )}
          </HStack>
        </TableCell>
      </TableRow>
    );
  };

  const skeletonRows = Array.from({ length: 6 }).map((_, i) => (
    <TableRow key={`skeleton-${i}`}>
      <TableCell>
        <VStack gap={2}>
          <Skeleton width={120} height={12} index={i} />
          <Skeleton width="70%" height={16} index={i} />
        </VStack>
      </TableCell>
      <TableCell className="hidden md:table-cell"><Skeleton width={110} height={20} index={i} /></TableCell>
      <TableCell className="hidden lg:table-cell"><Skeleton width={60} height={12} index={i} /></TableCell>
      <TableCell className="hidden md:table-cell"><Skeleton width={32} height={12} index={i} /></TableCell>
      <TableCell><Skeleton width={120} height={28} index={i} /></TableCell>
    </TableRow>
  ));

  return (
    <VStack gap={6} paddingBlock={6}>
      <VStack gap={1}>
        <Heading level={1}>Opportunities</Heading>
        <Text type="supporting">
          {selectedKeys.length === 0 ? "Viewing all companies" : `Filtering ${selectedKeys.length} company(ies)`}
        </Text>
        {hiddenCompanies.length > 0 && (
          <HStack gap={1.5} vAlign="center" wrap="wrap" className="pt-1">
            <Text type="supporting">Hidden:</Text>
            {hiddenCompanies.map((c) => (
              <Token
                key={c}
                size="sm"
                label={c}
                description={`Show ${c} jobs again`}
                onRemove={() => unhideCompany(c)}
              />
            ))}
          </HStack>
        )}
      </VStack>

      {/* Filters */}
      <VStack gap={3}>
        <HStack gap={3} wrap="wrap" vAlign="end">
          <TextInput
            label="Job title"
            placeholder="e.g. Software Engineer"
            startIcon={<Search size={16} aria-hidden />}
            value={titleSearch}
            onChange={(v) => setTitleSearch(v)}
            hasClear
            containerClassName="min-w-0 flex-1 basis-56"
          />
          <MultiSelector
            label="Companies"
            placeholder="All companies"
            options={companyOptions}
            value={selectedKeys}
            onChange={(v) => setSelectedKeys(v)}
            hasSearch
            searchPlaceholder={`Search ${companies.length} companies with open jobs`}
            hasClear
            presentation="adaptive"
            containerClassName="min-w-0 flex-1 basis-56"
          />
          <Selector
            label="State"
            options={STATE_OPTIONS}
            value={stateFilter}
            onChange={(v) => setStateFilter(v ?? "")}
            hasSearch
            searchPlaceholder="Search states"
            presentation="adaptive"
            containerClassName="min-w-0 flex-1 basis-44"
          />
        </HStack>
        <HStack gap={3} wrap="wrap" vAlign="center" hAlign="between">
          <SegmentedControl label="Timeframe" value={timeframe} onChange={setTimeframe} size="sm">
            {TIMEFRAMES.map((t) => (
              <SegmentedControlItem key={t.value} value={t.value} label={t.label} />
            ))}
          </SegmentedControl>
          <Button size="sm" variant="ghost" label="Reset filters" icon={<RotateCcw size={16} aria-hidden />} onClick={resetFilters} />
        </HStack>
        {selectedKeys.length > 10 && (
          <Text type="supporting" className="text-warning">
            Firestore &quot;in&quot; filter supports max 10 companies at a time. Only first 10 are applied.
          </Text>
        )}
      </VStack>

      {/* Results */}
      <VStack gap={3}>
        <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
          <HStack gap={2} vAlign="center">
            <Heading level={2}>Matched roles</Heading>
            {!listLoading && (
              <Text type="supporting" className="tabular-nums">
                {scoredCount} scored / {filteredJobs.length} total
              </Text>
            )}
          </HStack>
          <HStack gap={1.5} vAlign="center">
            <StatusDot variant="success" label="Live feed" />
            <Text type="supporting">Live feed</Text>
          </HStack>
        </HStack>

        {loadError && <Banner status="error" title={loadError} />}

        {!listLoading && aiOn && hasResume === false && (
          <Banner
            status="info"
            title="Add your resume to see how well each job fits you."
            endContent={<Button size="sm" label="Go to profile" href="/profile" />}
          />
        )}

        {listLoading || filteredJobs.length > 0 ? (
          <Table hasHover verticalAlign="top" aria-busy={listLoading || undefined}>
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Role</TableHeaderCell>
                <TableHeaderCell className="hidden md:table-cell">Match</TableHeaderCell>
                <TableHeaderCell className="hidden lg:table-cell">Discovered</TableHeaderCell>
                <TableHeaderCell className="hidden md:table-cell">Updated</TableHeaderCell>
                <TableHeaderCell><VisuallyHidden>Actions</VisuallyHidden></TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>{listLoading ? skeletonRows : filteredJobs.map(renderJobRow)}</TableBody>
          </Table>
        ) : loadError ? null : (
          <EmptyState
            title="No positions found"
            description="Adjust filters to see more roles."
            actions={<Button label="Reset filters" onClick={resetFilters} />}
          />
        )}
      </VStack>

      <TailoredResumeModal
        state={trState}
        contact={resumeContact()}
        onClose={() => setTrState((st) => ({ ...st, isOpen: false }))}
        onRetry={() => { if (trState.job) handleGenerateResume(null, trState.job, true); }}
        onDownloadPdf={() => handleDownloadResume("pdf")}
        onDownloadTex={() => handleDownloadResume("tex")}
      />
    </VStack>
  );
}
