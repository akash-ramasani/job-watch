"use client";

import { useEffect, useMemo, useState, useRef, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import { db } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import { BOARD_SOURCES, BOARD_RULES, parseBoardCareerUrl } from "../lib/jobBoards";
import { ADMIN_UID } from "../lib/constants";
import { track } from "../lib/analytics";
import type { AuthUser, Feed, FirestoreDate } from "../types";
import {
  errorMessage,
  hasToDate,
  type EndpointCheck,
  type GreenhouseSyncState,
  type OracleCareerUrl,
  type ParsedCareerUrl,
  type RunSyncResponse,
  type UrlRule,
  type UrlValidation,
  type WorkdayCareerUrl,
} from "../types/admin";

/** A fetch stopped by its AbortController (the form changed before the probe answered). */
function isAbortError(err: unknown): boolean {
  return (err as { name?: unknown } | null | undefined)?.name === "AbortError";
}

const ScrollReveal = ({ children, delay = 0 }: { children: ReactNode; delay?: number }) => {
  const [isVisible, setIsVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setTimeout(() => {
            setIsVisible(true);
          }, delay);
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.1, rootMargin: "0px 0px -50px 0px" }
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [delay]);

  return (
    <div
      ref={ref}
      className={`h-full transition-all duration-1000 ease-out ${
        isVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-12"
      }`}
    >
      {children}
    </div>
  );
};

const URL_RULES: Record<string, UrlRule> = {
  greenhouse: {
    label: "Greenhouse API Endpoint",
    placeholder: "https://boards-api.greenhouse.io/v1/boards/<company>/jobs",
    isValid: (u) =>
      /^https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/[^/]+\/jobs(?:\?.*)?$/i.test(u),
    normalize: (u) => u.trim().toLowerCase(),
  },
  ashby: {
    label: "AshbyHQ Job Board Endpoint",
    placeholder: "https://api.ashbyhq.com/posting-api/job-board/<company>",
    isValid: (u) =>
      /^https:\/\/api\.ashbyhq\.com\/posting-api\/job-board\/[^/?#]+(?:\?.*)?$/i.test(u),
    normalize: (u) => u.trim(),
  },
  eightfold: {
    label: "Eightfold.ai / Microsoft Careers API",
    placeholder: "https://<company>.eightfold.ai/api/pcsx/search?domain=<company>.com&...",
    isValid: (u) => /\/api\/pcsx\/search/i.test(u),
    normalize: (u) => u.trim(),
  },
  netflix: {
    label: "Netflix Careers API",
    placeholder: "https://explore.jobs.netflix.net/api/apply/v2/jobs?domain=netflix.com&...",
    isValid: (u) => u.includes("explore.jobs.netflix.net/api/apply/v2/jobs"),
    normalize: (u) => u.trim(),
  },
  workday: {
    label: "Workday Career Site URL",
    placeholder: "https://<company>.wd5.myworkdayjobs.com/<SiteName>",
    isValid: (u) => parseWorkdayCareerUrl(u) !== null,
    normalize: (u) => parseWorkdayCareerUrl(u)?.careerUrl || u.trim(),
  },
  oracle: {
    label: "Oracle Recruiting Cloud Career Site URL",
    placeholder: "https://<pod>.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/<Site>",
    isValid: (u) => parseOracleCareerUrl(u) !== null,
    normalize: (u) => parseOracleCareerUrl(u)?.careerUrl || u.trim(),
  },
  ...Object.fromEntries(
    BOARD_SOURCES.map((id): [string, UrlRule] => [
      id,
      {
        label: BOARD_RULES[id].label,
        placeholder: BOARD_RULES[id].placeholder,
        isValid: (u) => parseBoardCareerUrl(id, u) !== null,
        normalize: (u) => parseBoardCareerUrl(id, u)?.careerUrl || u.trim(),
      },
    ])
  ),
};

// Sources whose feed is keyed by a pasted career-site URL rather than a
// company slug (their endpoints are derived from the URL on the backend).
const URL_SOURCES = new Set<string>(["workday", "oracle", ...BOARD_SOURCES]);

// Oracle Recruiting Cloud sites are https://<pod>.fa.<region>.oraclecloud.com/
// hcmUI/CandidateExperience/<locale>/sites/<site>[/jobs|/job/<id>…]. Reduce to
// the canonical site URL; mirrors parseOracleFeedUrl in functions/index.js.
function parseOracleCareerUrl(raw: string | undefined): OracleCareerUrl | null {
  let u: URL;
  try {
    u = new URL((raw || "").trim());
  } catch {
    return null;
  }
  if (!/\.oraclecloud\.com$/i.test(u.hostname)) return null;
  const m = u.pathname.match(/\/hcmUI\/CandidateExperience\/([a-z]{2}(?:-[A-Z]{2})?)\/sites\/([^/?#]+)/i);
  if (!m) return null;
  const site = m[2];
  return {
    site,
    careerUrl: `https://${u.hostname}/hcmUI/CandidateExperience/en/sites/${site}`,
    apiUrl: `https://${u.hostname}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?finder=findReqs;siteNumber=${site}`,
  };
}

function parseCareerUrlFor(source: string, raw: string): ParsedCareerUrl | null {
  if (source === "workday") return parseWorkdayCareerUrl(raw);
  if (source === "oracle") return parseOracleCareerUrl(raw);
  if (BOARD_SOURCES.includes(source)) return parseBoardCareerUrl(source, raw);
  return null;
}

// Workday career pages are https://<tenant>.wd<N>.myworkdayjobs.com/<site>, often
// copied with a locale or job path attached. Reduce to the canonical site URL —
// the backend derives the JSON endpoint (/wday/cxs/<tenant>/<site>/jobs) from it.
// Mirrors parseWorkdayFeedUrl in functions/index.js.
function parseWorkdayCareerUrl(raw: string | undefined): WorkdayCareerUrl | null {
  let u: URL;
  try {
    u = new URL((raw || "").trim());
  } catch {
    return null;
  }
  const host = u.hostname.match(/^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/i);
  if (!host) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length && /^[a-z]{2}-[A-Z]{2}$/.test(parts[0])) parts.shift();
  const site = parts[0];
  if (!site || site === "wday") return null;
  const tenant = host[1];
  return {
    tenant,
    site,
    careerUrl: `https://${u.hostname}/${site}`,
    apiUrl: `https://${u.hostname}/wday/cxs/${tenant}/${site}/jobs`,
  };
}

const JOB_SOURCES: { id: string; title: string }[] = [
  { id: "greenhouse", title: "Greenhouse" },
  { id: "ashby", title: "AshbyHQ" },
  { id: "workday", title: "Workday" },
  { id: "oracle", title: "Oracle Cloud" },
  ...BOARD_SOURCES.map((id) => ({ id, title: BOARD_RULES[id].title })),
];

// The board's own name from what was typed: a pasted board link gives its
// name as is; otherwise letters, digits, "-", "_" and "." (Ashby names can
// carry a dot: "abnormal.ai" became "abnormalai", a board with no jobs,
// 2026-12-05).
function companyToSlug(name: string): string {
  const t = (name || "").trim();
  const m = t.match(/(?:jobs\.ashbyhq\.com|api\.ashbyhq\.com\/posting-api\/job-board)\/([^/?#\s]+)/i)
    || t.match(/boards(?:-api)?(?:\.eu)?\.greenhouse\.io\/(?:v1\/boards\/)?(?:embed\/job_board\?for=)?([^/?#&\s]+)/i)
    || t.match(/greenhouse\.io\/[^\s]*[?&]for=([^&#\s]+)/i);
  if (m) { try { return decodeURIComponent(m[1]); } catch { return m[1]; } }
  return t.toLowerCase().replace(/[^a-z0-9_.-]/g, "").replace(/^\.+|\.+$/g, "");
}

function buildFeedUrl(source: string, slug: string): string {
  if (source === "ashby") {
    return `https://api.ashbyhq.com/posting-api/job-board/${slug}`;
  }
  return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`;
}

// Lightweight URL used only for live validation — Greenhouse without
// ?content=true skips the full job descriptions (much smaller payload).
function buildCheckUrl(source: string, slug: string): string {
  if (source === "ashby") {
    return `https://api.ashbyhq.com/posting-api/job-board/${slug}`;
  }
  return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`;
}

function detectSourceFromUrl(raw: string | undefined): string {
  const u = (raw || "").trim().toLowerCase();
  if (u.includes("boards-api.greenhouse.io/v1/boards/")) return "greenhouse";
  if (u.includes("api.ashbyhq.com/posting-api/job-board/")) return "ashby";
  if (u.includes("explore.jobs.netflix.net/api/apply/v2/jobs")) return "netflix";
  if (u.includes("/api/pcsx/search")) return "eightfold";
  if (u.includes(".myworkdayjobs.com/")) return "workday";
  if (u.includes(".oraclecloud.com/hcmui/candidateexperience")) return "oracle";
  if (u.includes("lever.co/")) return "lever";
  if (u.includes("ats.rippling.com/") || u.includes("api.rippling.com/platform/api/ats/")) return "rippling";
  if (u.includes("workable.com")) return "workable";
  if (u.includes("smartrecruiters.com/")) return "smartrecruiters";
  if (u.includes(".bamboohr.com")) return "bamboohr";
  if (u.includes("peopleadmin.com") || /\/postings(\/|$)/.test(u)) return "peopleadmin";
  if (u.includes("governmentjobs.com/careers/") || u.includes("schooljobs.com/careers/")) return "neogov";
  if (u.includes("paycomonline.net")) return "paycom";
  if (u.includes("workforcenow.adp.com")) return "adp";
  if (u.includes("pageuppeople.com")) return "pageup";
  if (u.includes(".icims.com")) return "icims";
  if (u.includes(".csod.com")) return "cornerstone";
  if (u.includes("recruiting.paylocity.com")) return "paylocity";
  if (u.includes(".taleo.net")) return "taleo";
  if (u.includes(".ultipro.com") || u.includes(".ukg.net")) return "ukg";
  if (u.includes("apply.interfolio.com")) return "interfolio";
  if (u.includes("jobs.silkroad.com")) return "silkroad";
  if (u.includes("applicantpro.com")) return "applicantpro";
  if (u.includes(".avature.net")) return "avature";
  if (u.includes("brassring.com")) return "brassring";
  if (u.includes(".applytojob.com")) return "jazzhr";
  if (u.includes(".breezy.hr")) return "breezy";
  if (/\/us\/en(\/|$)/.test(u)) return "phenom";
  if (/\/search\/?$/.test(u)) return "successfactors";
  return "greenhouse";
}

function prettySourceLabel(source: string): string {
  if (source === "ashby" || source === "ashbyhq") return "AshbyHQ";
  if (source === "greenhouse") return "Greenhouse";
  if (source === "eightfold") return "Eightfold.ai";
  if (source === "netflix") return "Netflix";
  if (source === "workday") return "Workday";
  if (source === "oracle") return "Oracle Cloud";
  if (BOARD_RULES[source]) return BOARD_RULES[source].title;
  return source ? source.replace(/^./, (c) => c.toUpperCase()) : "Career site";
}

// One colour per platform family so a wall of cards reads at a glance.
const SOURCE_TONE: Record<string, string> = {
  greenhouse: "bg-emerald-50 text-emerald-700 ring-emerald-600/15",
  ashby: "bg-violet-50 text-violet-700 ring-violet-600/15",
  ashbyhq: "bg-violet-50 text-violet-700 ring-violet-600/15",
  lever: "bg-sky-50 text-sky-700 ring-sky-600/15",
  rippling: "bg-amber-50 text-amber-800 ring-amber-600/15",
  workday: "bg-blue-50 text-blue-700 ring-blue-600/15",
  oracle: "bg-red-50 text-red-700 ring-red-600/15",
  smartrecruiters: "bg-lime-50 text-lime-700 ring-lime-600/15",
  workable: "bg-cyan-50 text-cyan-700 ring-cyan-600/15",
  bamboohr: "bg-green-50 text-green-700 ring-green-600/15",
  peopleadmin: "bg-amber-50 text-amber-700 ring-amber-600/15",
  neogov: "bg-orange-50 text-orange-700 ring-orange-600/15",
  paycom: "bg-teal-50 text-teal-700 ring-teal-600/15",
  adp: "bg-rose-50 text-rose-700 ring-rose-600/15",
  icims: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-600/15",
  cornerstone: "bg-indigo-50 text-indigo-700 ring-indigo-600/15",
  taleo: "bg-stone-100 text-stone-700 ring-stone-600/15",
  ukg: "bg-pink-50 text-pink-700 ring-pink-600/15",
  phenom: "bg-purple-50 text-purple-700 ring-purple-600/15",
  successfactors: "bg-yellow-50 text-yellow-800 ring-yellow-600/15",
};
const sourceTone = (source: string): string => SOURCE_TONE[source] || "bg-slate-50 text-slate-700 ring-slate-600/15";

/** "3m ago" / "2h ago" / "Oct 12" for a Firestore Timestamp, Date or ISO string. */
function relTime(value: FirestoreDate | null | undefined): string | null {
  const d = hasToDate(value) ? value.toDate() : value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)}h ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The employer's own site for the logo and the caption, from the feed's website field or its careers host. */
const VENDOR_HOST = /(greenhouse\.io|ashbyhq\.com|lever\.co|rippling\.com|myworkdayjobs\.com|oraclecloud\.com|smartrecruiters\.com|workable\.com|bamboohr\.com|peopleadmin\.com|governmentjobs\.com|schooljobs\.com|paycomonline\.net|adp\.com|pageuppeople\.com|icims\.com|csod\.com|paylocity\.com|taleo\.net|ultipro\.com|ukg\.net|interfolio\.com|silkroad\.com|applicantpro\.com|avature\.net|brassring\.com|applytojob\.com|breezy\.hr|eightfold\.ai|netflix\.net)$/i;
function orgDomainFromCareerUrl(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (VENDOR_HOST.test(host)) return null;
    const parts = host.split(".");
    return parts.length > 2 && /^(careers?|jobs?|hr|apply|employment|recruit\w*|talent|www)$/.test(parts[0]) ? parts.slice(1).join(".") : host;
  } catch {
    return null;
  }
}

function validateUrlForSource(source: string, rawUrl: string): UrlValidation {
  const cleanUrl = (rawUrl || "").trim();
  if (!cleanUrl) return { ok: false, error: "Please enter a URL." };
  if (!/^https:\/\//i.test(cleanUrl)) {
    return { ok: false, error: "Please use a valid https:// URL." };
  }
  const rules = URL_RULES[source] || URL_RULES.greenhouse;
  if (!rules.isValid(cleanUrl)) {
    return {
      ok: false,
    error:
      source === "ashby"
        ? "Ashby URL should look like: https://api.ashbyhq.com/posting-api/job-board/<company>"
        : source === "eightfold"
          ? "Eightfold/Microsoft URL should look like: https://<domain>/api/pcsx/search?domain=<domain>&..."
          : source === "netflix"
            ? "Netflix URL should look like: https://explore.jobs.netflix.net/api/apply/v2/jobs?domain=netflix.com&..."
            : source === "workday"
              ? "Workday URL should look like: https://<company>.wd5.myworkdayjobs.com/<SiteName>"
              : source === "oracle"
                ? "Oracle Cloud URL should look like: https://<pod>.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/<Site>"
                : BOARD_RULES[source]
                  ? `${BOARD_RULES[source].title} URL should look like: ${BOARD_RULES[source].placeholder}`
                  : "Greenhouse URL should look like: https://boards-api.greenhouse.io/v1/boards/<company>/jobs",
    };
  }
  return { ok: true, normalizedUrl: rules.normalize(cleanUrl) };
}

function getDomainFromFeed(feed: Feed): string {
  try {
    const url = feed.url || "";
    if (feed.website) return String(feed.website).toLowerCase().replace(/^www\./, "");
    const own = orgDomainFromCareerUrl(url);
    if (own) return own;
    // Eightfold often has domain in params or subdomain
    if (feed.source === "eightfold" || url.includes("eightfold.ai")) {
      const match = url.match(/domain=([^&]+)/);
      if (match) return match[1];
      const host = new URL(url).hostname;
      return host.replace(".eightfold.ai", ".com");
    }
    // Netflix
    if (feed.source === "netflix") return "netflix.com";
    // Workday: tenant subdomain is usually the company's own domain name
    if (feed.source === "workday" || url.includes(".myworkdayjobs.com/")) {
      const wd = parseWorkdayCareerUrl(url);
      if (wd) return `${wd.tenant}.com`;
    }
    // Lever / Workable / SmartRecruiters / BambooHR: the company's slug
    if (feed.source && BOARD_SOURCES.includes(feed.source)) {
      const board = parseBoardCareerUrl(feed.source, url);
      if (board) return `${board.slug.toLowerCase().replace(/[^a-z0-9-]/g, "")}.com`;
    }
    // Greenhouse
    if (url.includes("greenhouse.io")) {
      const parts = url.split("/");
      const boardIdx = parts.indexOf("boards");
      if (boardIdx !== -1 && parts[boardIdx + 1]) return `${parts[boardIdx + 1]}.com`;
    }
    // Ashby
    if (url.includes("ashbyhq.com")) {
      const parts = url.split("/");
      return `${parts[parts.length - 1]}.com`;
    }
    // Fallback to company name
    return `${(feed.company || "company").toLowerCase().replace(/\s+/g, "")}.com`;
  } catch {
    return "google.com";
  }
}

// Global cache to track which logos have already finished loading in this session
const LOADED_LOGOS_CACHE = new Set<string>();

const LogoImage = ({ src, alt, company }: { src: string; alt?: string; company?: string }) => {
  const [loaded, setLoaded] = useState(LOADED_LOGOS_CACHE.has(src));

  const handleLoad = () => {
    LOADED_LOGOS_CACHE.add(src);
    setLoaded(true);
  };

  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onLoad={handleLoad}
        className={`max-h-9 max-w-[40px] object-contain filter grayscale group-hover:grayscale-0 transition-all duration-700 ease-out ${
          loaded ? "opacity-100 scale-100" : "opacity-0 scale-95"
        }`}
        onError={(e) => {
          e.currentTarget.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(String(company))}&background=f3f4f6&color=6366f1&bold=true`;
          handleLoad();
        }}
      />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="w-8 h-8 bg-gray-50 rounded-full animate-pulse" />
        </div>
      )}
    </div>
  );
};

/** "HTTP 404 Not Found for https://… Body: …" → "HTTP 404 Not Found". */
function shortFeedError(msg: unknown): string {
  return String(msg || "").split(". Body:")[0].replace(/ for https?:\/\/\S+/, "").slice(0, 120);
}

export default function Feeds({ user }: { user: AuthUser }) {
  const { showToast } = useToast();
  const searchParams = useSearchParams();

  const [company, setCompany] = useState(searchParams.get("company") || "");
  const [source, setSource] = useState("greenhouse");
  // Workday / Oracle feeds are keyed by the career-site URL, not a company slug.
  const [careerSiteUrl, setCareerSiteUrl] = useState("");
  // idle | checking | valid | invalid — live probe of the built endpoint
  const [endpointCheck, setEndpointCheck] = useState<EndpointCheck>({ status: "idle", jobCount: 0 });
  const [feeds, setFeeds] = useState<Feed[]>([]);
  // How the sync is reading Greenhouse under its request budget (functions/lib/hostBudget.cjs).
  const [ghStatus, setGhStatus] = useState<GreenhouseSyncState | null>(null);
  useEffect(() => onSnapshot(doc(db, "users", ADMIN_UID, "syncState", "greenhouse"), (d) => setGhStatus(d.exists() ? (d.data() as GreenhouseSyncState) : null), () => setGhStatus(null)), []);
  const [busyArchiveId, setBusyArchiveId] = useState<string | null>(null);
  const [busyRunNow, setBusyRunNow] = useState(false);

  const LOGO_KEY = process.env.NEXT_PUBLIC_LOGO_DEV_KEY || "";

  useEffect(() => {
    const feedsRef = collection(db, "users", ADMIN_UID, "feeds");
    const qFeeds = query(feedsRef, orderBy("createdAt", "desc"));
    return onSnapshot(qFeeds, (snap) =>
      setFeeds(snap.docs.map((d): Feed => ({ id: d.id, ...d.data() })))
    );
  }, [user.uid]);

  const activeFeeds = useMemo(() => feeds.filter((f) => !f.archivedAt), [feeds]);
  const archivedFeeds = useMemo(() => feeds.filter((f) => !!f.archivedAt), [feeds]);
  // Feeds whose last sync failed (the sync writes lastError only when a feed's
  // health changes, and clears it when the feed recovers).
  const failingFeeds = useMemo(
    // A 429 is the board host refusing the sync for asking too often, not a
    // broken board: the sync's budget handles it, and it is not listed here.
    () => activeFeeds.filter((f) => f.lastError && !/\bHTTP 429\b/.test(String(f.lastError))).sort((a, b) => (a.company || "").localeCompare(b.company || "")),
    [activeFeeds]
  );

  // Live-check the built endpoint on every company/radio change (debounced).
  useEffect(() => {
    // Workday's and Oracle's endpoints send no CORS headers, so the browser
    // can't probe them. Validate the URL shape here; the first sync verifies it
    // for real and surfaces any problem in the feed's lastError.
    const board = BOARD_SOURCES.includes(source) ? parseBoardCareerUrl(source, careerSiteUrl) : null;
    const probe = board?.probe;
    if (probe) {
      // Lever, Workable and SmartRecruiters answer browser requests: count the live jobs.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- shows "checking" at once when the form changes, before the debounced probe
      setEndpointCheck({ status: "checking", jobCount: 0 });
      const ctrl = new AbortController();
      const timer = setTimeout(async () => {
        try {
          const resp = await fetch(probe.url, { signal: ctrl.signal });
          const data: unknown = resp.ok ? await resp.json().catch(() => null) : null;
          const jobCount = data ? probe.count(data) : 0;
          setEndpointCheck(jobCount > 0 ? { status: "valid", jobCount } : { status: "invalid", jobCount: 0 });
        } catch (err) {
          if (!isAbortError(err)) setEndpointCheck({ status: "invalid", jobCount: 0 });
        }
      }, 500);
      return () => {
        clearTimeout(timer);
        ctrl.abort();
      };
    }
    if (URL_SOURCES.has(source)) {
      const parsed = parseCareerUrlFor(source, careerSiteUrl);
      setEndpointCheck(
        !careerSiteUrl.trim()
          ? { status: "idle", jobCount: 0 }
          : parsed
            ? { status: "valid", jobCount: 0 }
            : { status: "invalid", jobCount: 0 }
      );
      return;
    }
    const slug = companyToSlug(company);
    if (!slug) {
      setEndpointCheck({ status: "idle", jobCount: 0 });
      return;
    }
    setEndpointCheck({ status: "checking", jobCount: 0 });
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const resp = await fetch(buildCheckUrl(source, slug), { signal: ctrl.signal });
        const data: { jobs?: unknown } | null = resp.ok ? await resp.json().catch(() => null) : null;
        const jobCount = Array.isArray(data?.jobs) ? data.jobs.length : 0;
        setEndpointCheck(
          jobCount > 0
            ? { status: "valid", jobCount }
            : { status: "invalid", jobCount: 0 }
        );
      } catch (err) {
        if (!isAbortError(err)) setEndpointCheck({ status: "invalid", jobCount: 0 });
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [company, source, careerSiteUrl]);

  async function addFeed(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanCompany = company.trim();
    if (!cleanCompany) return;

    const isUrlSource = URL_SOURCES.has(source);
    const slug = companyToSlug(cleanCompany);
    if (!isUrlSource && !slug) {
      showToast("Please enter a valid company name.", "error");
      return;
    }

    if (endpointCheck.status === "checking") {
      showToast("Still verifying the endpoint — one moment.", "error");
      return;
    }
    if (endpointCheck.status !== "valid") {
      showToast(
        isUrlSource
          ? `Paste the company's ${prettySourceLabel(source)} career site URL (${URL_RULES[source].placeholder}).`
          : "This endpoint has no job data. Check the company name and job board.",
        "error"
      );
      return;
    }

    // The canonical URL, so a board's bare name ("bedrock-data" for Rippling) or a link without https:// is accepted too.
    const builtUrl = isUrlSource ? parseCareerUrlFor(source, careerSiteUrl)?.careerUrl || careerSiteUrl : buildFeedUrl(source, slug);
    const v = validateUrlForSource(source, builtUrl);
    if (!v.ok) {
      showToast(v.error, "error");
      return;
    }

    const candidate = (v.normalizedUrl || "").toLowerCase();
    const isDuplicate = feeds.some((f) => (f.url || "").toLowerCase() === candidate);
    if (isDuplicate) {
      showToast("This feed URL has already been added.", "error");
      return;
    }

    try {
      const added = await addDoc(collection(db, "users", ADMIN_UID, "feeds"), {
        company: cleanCompany,
        url: v.normalizedUrl,
        source,
        createdAt: serverTimestamp(),
        archivedAt: null,
        lastCheckedAt: null,
        lastError: null,
      });
      showToast(
        `${cleanCompany} (${prettySourceLabel(source)}) feed added. Bringing in its current openings…`,
        "success"
      );
      backfillFeed(added.id);
      setCompany("");
      setCareerSiteUrl("");
    } catch (err) {
      console.error(err);
      showToast("Failed to add feed. Please try again.", "error");
    }
  }

  // A new feed only sees jobs updated from now on; pull in the last 3 days'
  // openings once (fire and forget — the sync can take a minute).
  async function backfillFeed(feedId: string) {
    try {
      const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || db.app.options.projectId;
      const idToken = await user.getIdToken();
      fetch(`https://us-central1-${projectId}.cloudfunctions.net/runSyncNow?feedIds=${encodeURIComponent(feedId)}&lookbackHours=72`, {
        headers: { Authorization: `Bearer ${idToken}`, "X-Session-Token": localStorage.getItem("jw_session_token") || "" },
      }).catch(() => {});
    } catch {
      /* the next scheduled sync picks the feed up anyway */
    }
  }

  async function runSyncNow() {
    setBusyRunNow(true);
    const startedAt = Date.now();
    track("sync_triggered");
    try {
      const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || db.app.options.projectId;
      if (!projectId) {
        showToast("Missing project id env.", "error");
        return;
      }
      const idToken = await user.getIdToken();
      const endpoint = `https://us-central1-${projectId}.cloudfunctions.net/runSyncNow?userId=${encodeURIComponent(ADMIN_UID)}`;
      const resp = await fetch(endpoint, { 
        method: "GET",
        headers: {
          "X-Session-Token": localStorage.getItem("jw_session_token") || "",
          "Authorization": `Bearer ${idToken}`
        }
      });
      const data: RunSyncResponse | null = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        track("sync_failed", { status: resp.status, duration_ms: Date.now() - startedAt });
        showToast(data?.error || "Manual run failed.", "error");
        return;
      }
      track("sync_completed", {
        scanned: data?.scanned || 0,
        updated: data?.updated || 0,
        duration_ms: Date.now() - startedAt,
      });
      showToast(`Sync complete. Scanned ${data?.scanned || 0}, wrote ${data?.updated || 0}`, "success");
    } catch (e) {
      const message = errorMessage(e);
      track("sync_failed", { reason: message?.slice(0, 80) || "unknown", duration_ms: Date.now() - startedAt });
      console.error(e);
      showToast(message || "Manual run failed.", "error");
    } finally {
      setBusyRunNow(false);
    }
  }



  async function archiveFeed(feedId: string) {
    setBusyArchiveId(feedId);
    try {
      await updateDoc(doc(db, "users", ADMIN_UID, "feeds", feedId), { archivedAt: serverTimestamp() });
      showToast("Feed archived", "info");
    } catch (err) {
      console.error(err);
      showToast("Error archiving feed", "error");
    } finally {
      setBusyArchiveId(null);
    }
  }

  async function restoreFeed(feedId: string) {
    setBusyArchiveId(feedId);
    try {
      await updateDoc(doc(db, "users", ADMIN_UID, "feeds", feedId), { archivedAt: null });
      showToast("Feed restored to active", "success");
    } catch (err) {
      console.error(err);
      showToast("Error restoring feed", "error");
    } finally {
      setBusyArchiveId(null);
    }
  }

  const copyToClipboard = (text: string | undefined) => {
    navigator.clipboard.writeText(String(text));
    showToast("URL copied to clipboard", "success");
  };

  // The pasted career-site URL in its canonical form, for the line under the form.
  const parsedCareer = URL_SOURCES.has(source) ? parseCareerUrlFor(source, careerSiteUrl) : null;

  return (
    <div className="page-wrapper">
      <div className="page-header">
        <h1>Feed Management</h1>
        <p>Connect Greenhouse, AshbyHQ, Workday, Oracle Cloud, Lever, Rippling, Workable, SmartRecruiters and BambooHR job boards, manage your sources, and trigger syncs.</p>
      </div>

      <div className="section-grid">
        <div className="bg-indigo-50/30 p-6 rounded-2xl border border-indigo-100/50">
          <h2 className="text-[10px] font-black uppercase tracking-widest text-indigo-900/60">
            Job Board Sources
          </h2>
          <p className="mt-2 text-sm text-indigo-900/80 leading-relaxed">
            Connect <span className="font-semibold">Greenhouse</span>,{" "}
            <span className="font-semibold">AshbyHQ</span>,{" "}
            <span className="font-semibold">Workday</span> (NVIDIA, Salesforce, Intel, etc.),{" "}
            <span className="font-semibold">Oracle Cloud</span> (Oracle, JPMorgan Chase, Dell, etc.),{" "}
            <span className="font-semibold">Lever</span>, <span className="font-semibold">Rippling</span>,{" "}
            <span className="font-semibold">Workable</span>,{" "}
            <span className="font-semibold">SmartRecruiters</span> (ServiceNow, Western Digital, etc.),{" "}
            <span className="font-semibold">BambooHR</span> and{" "}
            <span className="font-semibold">Eightfold.ai</span> (Microsoft, etc.) job boards.
          </p>

          <div className="mt-6">
            <button
              onClick={runSyncNow}
              disabled={busyRunNow}
              className="btn-primary w-full shadow-lg shadow-indigo-200/50 uppercase tracking-widest text-[11px] font-black py-3"
            >
              {busyRunNow ? "Syncing..." : "Run sync now"}
            </button>
          </div>

          <p className="mt-4 text-[11px] text-indigo-900/50 leading-relaxed italic">
            This triggers the backend ingestion immediately. Check results in the sync history.
          </p>
        </div>

        <div className="md:col-span-2">
          <form onSubmit={addFeed} className="space-y-4 bg-white p-6 rounded-2xl border border-gray-100 shadow-sm">
            <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-6">
              <div className="sm:col-span-4">
                <label className="block text-xs font-black uppercase tracking-widest text-gray-400">
                  Company Name
                </label>
                <input
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  className="input-standard mt-2"
                  placeholder={
                    source === "workday"
                      ? "e.g. NVIDIA, Salesforce, Intel"
                      : source === "oracle"
                        ? "e.g. Oracle, JPMorgan Chase, Dell"
                        : BOARD_RULES[source]
                          ? BOARD_RULES[source].example
                          : "e.g. otter, stradahq, thetradedesk"
                  }
                />
              </div>

              {URL_SOURCES.has(source) && (
                <div className="col-span-full">
                  <label className="block text-xs font-black uppercase tracking-widest text-gray-400">
                    {URL_RULES[source].label}
                  </label>
                  <input
                    value={careerSiteUrl}
                    onChange={(e) => setCareerSiteUrl(e.target.value)}
                    className="input-standard mt-2"
                    placeholder={URL_RULES[source].placeholder}
                    spellCheck={false}
                  />
                </div>
              )}

              <div className="col-span-full">
                <fieldset>
                  <legend className="text-xs font-black uppercase tracking-widest text-gray-400">
                    Job Board
                  </legend>
                  <div className="mt-3 space-y-6 sm:flex sm:flex-wrap sm:items-center sm:space-y-0 sm:gap-x-10 sm:gap-y-3">
                    {JOB_SOURCES.map((jobSource) => (
                      <div key={jobSource.id} className="flex items-center">
                        <input
                          checked={source === jobSource.id}
                          onChange={() => setSource(jobSource.id)}
                          id={jobSource.id}
                          name="job-source"
                          type="radio"
                          className="relative size-4 appearance-none rounded-full border border-gray-300 bg-white before:absolute before:inset-1 before:rounded-full before:bg-white not-checked:before:hidden checked:border-indigo-600 checked:bg-indigo-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:border-gray-300 disabled:bg-gray-100 disabled:before:bg-gray-400 forced-colors:appearance-auto forced-colors:before:hidden"
                        />
                        <label htmlFor={jobSource.id} className="ml-3 block text-sm/6 font-medium text-gray-900">
                          {jobSource.title}
                        </label>
                      </div>
                    ))}
                  </div>
                </fieldset>
                <p
                  className={`mt-3 text-[11px] leading-relaxed break-all ${
                    endpointCheck.status === "valid"
                      ? "text-emerald-600"
                      : endpointCheck.status === "invalid"
                        ? "text-red-600"
                        : "text-gray-400"
                  }`}
                >
                  {URL_SOURCES.has(source)
                    ? parsedCareer
                      ? `${parsedCareer.apiUrl}${
                          !parsedCareer.probe
                            ? " — verified on first sync"
                            : endpointCheck.status === "valid"
                              ? ` — ${endpointCheck.jobCount}${endpointCheck.jobCount >= (parsedCareer.probe.cap || Infinity) ? "+" : ""} ${parsedCareer.probe.unit || "jobs"} live`
                              : endpointCheck.status === "invalid"
                                ? source === "smartrecruiters"
                                  ? " — no US jobs for this company ID"
                                  : " — no jobs on this board"
                                : " — checking…"
                        }`
                      : careerSiteUrl.trim()
                        ? `Not a ${prettySourceLabel(source)} career site URL — expected ${URL_RULES[source].placeholder}`
                        : `Paste the company's ${prettySourceLabel(source)} career page; the JSON endpoint is derived from it.`
                    : companyToSlug(company)
                      ? `${buildFeedUrl(source, companyToSlug(company))}${
                          endpointCheck.status === "valid"
                            ? ` — ${endpointCheck.jobCount} jobs live`
                            : endpointCheck.status === "invalid"
                              ? " — no data at this endpoint"
                              : " — checking…"
                        }`
                      : "The API endpoint is built automatically from the company name."}
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="btn-primary uppercase tracking-widest text-[11px] font-black px-8"
              >
                Add Feed
              </button>
            </div>
          </form>
        </div>
      </div>

      {ghStatus?.last && (() => {
        const l = ghStatus.last;
        const f = ghStatus.fresh;
        // eslint-disable-next-line react-hooks/purity -- compares the stored cool-down end with the time of this render, as before
        const resting = Number(ghStatus.coolUntil) > Date.now();
        const pct = (n: number | undefined) => (f?.n ? `${Math.round((100 * Number(n)) / f.n)}%` : "");
        return (
          <div className={`mt-16 rounded-2xl ring-1 p-6 ${resting || l.refused ? "ring-amber-200 bg-amber-50/50" : "ring-gray-100 bg-gray-50/60"}`}>
            <h3 className="text-sm font-bold text-gray-900">Greenhouse reading · {resting ? "resting after a refusal" : l.refused ? `${l.refused} refused last run` : "within its limit"}</h3>
            <p className="text-xs text-gray-600 mt-1">
              Last run read {l.read} of {l.boards} boards (budget {ghStatus.budget} boards per 2 minutes{ghStatus.ceil ? `, held under the level Greenhouse last refused (${ghStatus.ceil})` : ""}; every board at least every {l.turnMin} min, busy ones about every minute), {l.matched || 0} new matching posting{l.matched === 1 ? "" : "s"}.
              {f?.n ? ` Today: ${f.n} matching postings found, ${pct(f.in2)} within 2 minutes of being published, ${pct(f.in10)} within 10, slowest ${f.maxMin} min.` : ""}
            </p>
          </div>
        );
      })()}

      {failingFeeds.length > 0 && (
        <div className="mt-16 rounded-2xl ring-1 ring-red-100 bg-red-50/40 p-6">
          <h3 className="text-sm font-bold text-gray-900">Needs attention · {failingFeeds.length} failing</h3>
          <p className="text-xs text-gray-500 mt-1">
            These boards errored on their last sync, so their jobs aren&apos;t coming in. A 404 usually means the company renamed its board or moved to another job system. Boards that return 404 for 14 days are archived automatically.
          </p>
          <ul className="mt-4 divide-y divide-red-100">
            {failingFeeds.map((feed) => {
              const since = hasToDate(feed.lastErrorAt) ? feed.lastErrorAt.toDate() : null;
              return (
                <li key={feed.id} className="py-2.5 flex items-center gap-3">
                  <span className="h-2 w-2 flex-shrink-0 rounded-full bg-red-400" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-gray-900 truncate">
                      {feed.company} <span className="font-normal text-gray-400">· {prettySourceLabel(feed.source || detectSourceFromUrl(feed.url))}</span>
                    </p>
                    <p className="text-xs text-gray-500 truncate" title={feed.lastError ?? undefined}>
                      {shortFeedError(feed.lastError)}{since ? ` · since ${since.toLocaleDateString()}` : ""}
                    </p>
                  </div>
                  <button type="button" onClick={() => copyToClipboard(feed.url)} className="text-xs text-gray-500 hover:text-indigo-600">Copy URL</button>
                  <button
                    type="button"
                    onClick={() => archiveFeed(feed.id)}
                    disabled={busyArchiveId === feed.id}
                    className="text-xs font-semibold text-amber-700 hover:text-amber-800 disabled:opacity-50"
                  >
                    Archive
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="mt-16">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h3 className="text-xl font-bold text-gray-900">Active Monitoring</h3>
            <p className="text-sm text-gray-500 mt-1">Currently tracking {activeFeeds.length} job boards</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {activeFeeds.map((feed, idx) => {
            const domain = getDomainFromFeed(feed);
            const logoUrl = `https://img.logo.dev/${domain}?token=${LOGO_KEY}&retina=true`;
            const source = feed.source || detectSourceFromUrl(feed.url);
            // Feed docs change only when their health changes, so the caption is the
            // failure time when there is one and the day the feed was added otherwise.
            const failedAgo = feed.lastError ? relTime(feed.lastErrorAt) : null;
            const added = relTime(feed.createdAt);

            return (
              <ScrollReveal key={feed.id} delay={(idx % 4) * 60}>
                <div className={`group relative flex h-full flex-col rounded-2xl bg-white p-5 shadow-sm ring-1 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-indigo-500/10 ${feed.lastError ? "ring-red-200" : "ring-gray-100 hover:ring-indigo-100"}`}>
                  <div className="absolute right-3 top-3 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      onClick={() => copyToClipboard(feed.url)}
                      className="rounded-md bg-gray-50 p-1.5 text-gray-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
                      title="Copy feed URL"
                    >
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                      </svg>
                    </button>
                    <button
                      onClick={() => archiveFeed(feed.id)}
                      disabled={busyArchiveId === feed.id}
                      className="rounded-md bg-gray-50 p-1.5 text-gray-400 transition-colors hover:bg-amber-50 hover:text-amber-600"
                      title="Archive feed"
                    >
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="m20.25 7.5-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z" />
                      </svg>
                    </button>
                  </div>

                  <div className="flex items-start gap-3.5 pr-14">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gray-50 ring-1 ring-gray-100">
                      <LogoImage src={logoUrl} alt={feed.company} company={feed.company} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="line-clamp-2 text-[15px] font-semibold leading-snug tracking-tight text-gray-900" title={feed.company}>
                        {feed.company}
                      </h4>
                      <a
                        href={feed.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 block truncate text-xs text-gray-400 transition-colors hover:text-indigo-600"
                        title={feed.url}
                      >
                        {domain}
                      </a>
                    </div>
                  </div>

                  <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ring-1 ring-inset ${sourceTone(source)}`}>
                        {prettySourceLabel(source)}
                      </span>
                      {feed.capExempt && (
                        <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/15" title="H-1B cap-exempt employer">
                          Cap-exempt
                        </span>
                      )}
                    </div>
                    {feed.lastError ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-red-500" title={feed.lastError}>
                        <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                        Sync failed{failedAgo ? ` · ${failedAgo}` : ""}
                      </span>
                    ) : added ? (
                      <span className="shrink-0 text-[11px] text-gray-400" title="Added">
                        Added {added}
                      </span>
                    ) : null}
                  </div>
                </div>
              </ScrollReveal>
            );
          })}

          {activeFeeds.length === 0 && (
            <div className="col-span-full bg-white py-20 text-center">
              <p className="text-sm text-gray-400 italic">No active feeds. Add one above to start monitoring.</p>
            </div>
          )}
        </div>

        {archivedFeeds.length > 0 && (
          <div className="mt-16">
            <h3 className="text-xs font-black uppercase tracking-widest text-gray-400 mb-6">Archived History</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
               {archivedFeeds.map((feed) => (
                <div key={feed.id} className="group bg-gray-50/50 p-4 rounded-xl border border-gray-100 flex flex-col items-center opacity-60 hover:opacity-100 transition-opacity">
                  <span className="text-[10px] font-bold text-gray-900 truncate w-full text-center">{feed.company}</span>
                  <button
                    onClick={() => restoreFeed(feed.id)}
                    className="mt-2 text-[9px] font-black uppercase tracking-widest text-indigo-600 hover:text-indigo-800"
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

