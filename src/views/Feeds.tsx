"use client";

import { ON_AWS, functionUrl } from "../lib/backend";
import { useEffect, useMemo, useState, type FormEvent } from "react";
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
import { Archive, Copy, Rss } from "lucide-react";
import { db } from "../firestore";
import { useToast } from "../components/Toast/ToastProvider";
import { BOARD_SOURCES, BOARD_RULES, parseBoardCareerUrl } from "../lib/jobBoards";
import { ADMIN_UID } from "../lib/constants";
import { track } from "../lib/analytics";
import { useShownCount } from "../hooks/useShownCount";
import {
  ActionButton,
  Badge,
  EmptyState,
  IconButton,
  ListCard,
  ListRow,
  Page,
  RadioCardGroup,
  RowSkeleton,
  SectionCard,
  Skeleton,
  TextInput,
  cn,
  labelCls,
} from "../components/kit";
// (Not part of "../components/kit": see the note at the top of its index.ts.)
import { Reveal } from "../components/kit/Reveal";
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
    <div className="relative flex size-full items-center justify-center">
      {/* Grey until the row is under the pointer (the switch is not animated: only opacity and scale are); the logo
          fades in once it has loaded. */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onLoad={handleLoad}
        className={cn(
          "max-h-7 max-w-7 object-contain grayscale transition-[opacity,scale] duration-200 ease-out group-hover:grayscale-0",
          loaded ? "scale-100 opacity-100" : "scale-95 opacity-0",
        )}
        onError={(e) => {
          e.currentTarget.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(String(company))}&background=f3f4f6&color=6366f1&bold=true`;
          handleLoad();
        }}
      />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Skeleton className="size-7 rounded-full" />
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
  const [feedsLoaded, setFeedsLoaded] = useState(false);
  // How the sync is reading Greenhouse under its request budget (functions/lib/hostBudget.cjs).
  const [ghStatus, setGhStatus] = useState<GreenhouseSyncState | null>(null);
  useEffect(() => onSnapshot(doc(db, "users", ADMIN_UID, "syncState", "greenhouse"), (d) => setGhStatus(d.exists() ? (d.data() as GreenhouseSyncState) : null), () => setGhStatus(null)), []);
  const [busyArchiveId, setBusyArchiveId] = useState<string | null>(null);
  const [busyRunNow, setBusyRunNow] = useState(false);

  const LOGO_KEY = process.env.NEXT_PUBLIC_LOGO_DEV_KEY || "";

  useEffect(() => {
    const feedsRef = collection(db, "users", ADMIN_UID, "feeds");
    const qFeeds = query(feedsRef, orderBy("createdAt", "desc"));
    return onSnapshot(qFeeds, (snap) => {
      setFeeds(snap.docs.map((d): Feed => ({ id: d.id, ...d.data() })));
      setFeedsLoaded(true);
    });
  }, [user.uid]);

  const activeFeeds = useMemo(() => feeds.filter((f) => !f.archivedAt), [feeds]);
  const archivedFeeds = useMemo(() => feeds.filter((f) => !!f.archivedAt), [feeds]);
  // The cards are drawn 60 at a time, more as the page is scrolled (hooks/useShownCount): there is one per board,
  // thousands of them, each with a logo to fetch. The count above the grid is still of all of them.
  const { count: shownFeeds, more: moreFeeds, sentinel: moreFeedsMarker } = useShownCount(activeFeeds.length);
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
      fetch(`${ON_AWS ? functionUrl("runSyncNow") : `https://us-central1-${projectId}.cloudfunctions.net/runSyncNow`}?feedIds=${encodeURIComponent(feedId)}&lookbackHours=72`, {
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
      const endpoint = `${ON_AWS ? functionUrl("runSyncNow") : `https://us-central1-${projectId}.cloudfunctions.net/runSyncNow`}?userId=${encodeURIComponent(ADMIN_UID)}`;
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

  // The cards' places in the stack, for their entrance (Reveal).
  let card = 0;

  return (
    <Page
      heading="Feed Management"
      subheading="Connect Greenhouse, AshbyHQ, Workday, Oracle Cloud, Lever, Rippling, Workable, SmartRecruiters and BambooHR job boards, manage your sources, and trigger syncs."
    >
      <div className="space-y-6">
        {/* ═══ ADD A FEED ═══ */}
        <Reveal index={card++}>
          <SectionCard
            title="Job board sources"
            description={
              <>
                Connect <span className="font-medium text-gray-900">Greenhouse</span>,{" "}
                <span className="font-medium text-gray-900">AshbyHQ</span>,{" "}
                <span className="font-medium text-gray-900">Workday</span> (NVIDIA, Salesforce, Intel, etc.),{" "}
                <span className="font-medium text-gray-900">Oracle Cloud</span> (Oracle, JPMorgan Chase, Dell, etc.),{" "}
                <span className="font-medium text-gray-900">Lever</span>, <span className="font-medium text-gray-900">Rippling</span>,{" "}
                <span className="font-medium text-gray-900">Workable</span>,{" "}
                <span className="font-medium text-gray-900">SmartRecruiters</span> (ServiceNow, Western Digital, etc.),{" "}
                <span className="font-medium text-gray-900">BambooHR</span> and{" "}
                <span className="font-medium text-gray-900">Eightfold.ai</span> (Microsoft, etc.) job boards.
              </>
            }
            onSubmit={addFeed}
            footer={<ActionButton type="submit">Add feed</ActionButton>}
          >
            <div className="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-6">
              <div className="sm:col-span-4">
                <label htmlFor="feed-company" className={labelCls}>
                  Company name
                </label>
                <TextInput
                  id="feed-company"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  className="mt-2"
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
                  <label htmlFor="feed-career-url" className={labelCls}>
                    {URL_RULES[source].label}
                  </label>
                  <TextInput
                    id="feed-career-url"
                    value={careerSiteUrl}
                    onChange={(e) => setCareerSiteUrl(e.target.value)}
                    className="mt-2"
                    placeholder={URL_RULES[source].placeholder}
                    spellCheck={false}
                  />
                </div>
              )}

              <div className="col-span-full">
                <RadioCardGroup
                  legend="Job board"
                  legendVisible
                  name="job-source"
                  variant="pill"
                  value={source}
                  onChange={setSource}
                  options={JOB_SOURCES}
                />
                {/* The endpoint the feed will read and what the live check found: green when it has jobs, red when
                    it has none or the URL is not the board's. */}
                <p
                  aria-live="polite"
                  className={cn(
                    "mt-3 break-all text-xs/5",
                    endpointCheck.status === "valid" ? "text-emerald-700" : endpointCheck.status === "invalid" ? "text-red-600" : "text-gray-500",
                  )}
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
          </SectionCard>
        </Reveal>

        {/* ═══ RUN A SYNC ═══ */}
        <Reveal index={card++}>
          <SectionCard
            title="Manual sync"
            description="This triggers the backend ingestion immediately. Check results in the sync history."
            action={
              <ActionButton onClick={runSyncNow} loading={busyRunNow} loadingLabel="Syncing...">
                Run sync now
              </ActionButton>
            }
          />
        </Reveal>

        {/* ═══ GREENHOUSE READING ═══ */}
        {ghStatus?.last && (() => {
          const l = ghStatus.last;
          const f = ghStatus.fresh;
          // eslint-disable-next-line react-hooks/purity -- compares the stored cool-down end with the time of this render, as before
          const resting = Number(ghStatus.coolUntil) > Date.now();
          const pct = (n: number | undefined) => (f?.n ? `${Math.round((100 * Number(n)) / f.n)}%` : "");
          return (
            <Reveal index={card++}>
              <SectionCard
                title="Greenhouse reading"
                description={
                  <>
                    Last run read {l.read} of {l.boards} boards (budget {ghStatus.budget} boards per 2 minutes{ghStatus.ceil ? `, held under the level Greenhouse last refused (${ghStatus.ceil})` : ""}; every board at least every {l.turnMin} min, busy ones about every minute), {l.matched || 0} new matching posting{l.matched === 1 ? "" : "s"}.
                    {f?.n ? ` Today: ${f.n} matching postings found, ${pct(f.in2)} within 2 minutes of being published, ${pct(f.in10)} within 10, slowest ${f.maxMin} min.` : ""}
                  </>
                }
                // A refusal is the board host asking the sync to slow down, not a fault: shown in ink, not red.
                action={
                  <Badge tone={resting || l.refused ? "dark" : "neutral"}>
                    {resting ? "resting after a refusal" : l.refused ? `${l.refused} refused last run` : "within its limit"}
                  </Badge>
                }
              />
            </Reveal>
          );
        })()}

        {/* ═══ NEEDS ATTENTION ═══ */}
        {failingFeeds.length > 0 && (
          <Reveal index={card++}>
            <ListCard
              title="Needs attention"
              description="These boards errored on their last sync, so their jobs aren't coming in. A 404 usually means the company renamed its board or moved to another job system. Boards that return 404 for 14 days are archived automatically."
              action={<Badge tone="negative">{failingFeeds.length} failing</Badge>}
            >
              {failingFeeds.map((feed) => {
                const since = hasToDate(feed.lastErrorAt) ? feed.lastErrorAt.toDate() : null;
                return (
                  <ListRow key={feed.id}>
                    <span aria-hidden className="size-2 shrink-0 rounded-full bg-red-500" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm/6 font-medium text-gray-900">
                        {feed.company} <span className="font-normal text-gray-500">· {prettySourceLabel(feed.source || detectSourceFromUrl(feed.url))}</span>
                      </p>
                      <p className="truncate text-xs/5 text-gray-500" title={feed.lastError ?? undefined}>
                        {shortFeedError(feed.lastError)}{since ? ` · since ${since.toLocaleDateString()}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <ActionButton variant="ghost" size="sm" onClick={() => copyToClipboard(feed.url)}>
                        Copy URL
                      </ActionButton>
                      <ActionButton variant="secondary" size="sm" onClick={() => archiveFeed(feed.id)} disabled={busyArchiveId === feed.id}>
                        Archive
                      </ActionButton>
                    </div>
                  </ListRow>
                );
              })}
            </ListCard>
          </Reveal>
        )}

        {/* ═══ ACTIVE MONITORING ═══ */}
        <Reveal index={card++}>
          <ListCard
            title="Active monitoring"
            description={`Currently tracking ${activeFeeds.length} job boards`}
            empty={
              !feedsLoaded ? (
                <div role="status" aria-label="Loading feeds" className="divide-y divide-gray-900/10">
                  {Array.from({ length: 8 }, (_, i) => <RowSkeleton key={i} tile="size-10" right={1} className="px-4 py-4 sm:px-8" />)}
                </div>
              ) : (
                <EmptyState icon={<Rss />} title="No active feeds" description="Add one above to start monitoring." />
              )
            }
          >
            {feedsLoaded && activeFeeds.slice(0, shownFeeds).map((feed) => {
              const domain = getDomainFromFeed(feed);
              const logoUrl = `https://img.logo.dev/${domain}?token=${LOGO_KEY}&retina=true`;
              const source = feed.source || detectSourceFromUrl(feed.url);
              // Feed docs change only when their health changes, so the caption is the
              // failure time when there is one and the day the feed was added otherwise.
              const failedAgo = feed.lastError ? relTime(feed.lastErrorAt) : null;
              const added = relTime(feed.createdAt);

              return (
                <ListRow key={feed.id} className="group">
                  <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gray-900/[0.03]">
                    <LogoImage src={logoUrl} alt={feed.company} company={feed.company} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm/6 font-medium text-gray-900" title={feed.company}>
                      {feed.company}
                    </p>
                    <p className="flex min-w-0 items-center gap-1.5 text-xs/5 text-gray-500">
                      <a
                        href={feed.url}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate transition-colors duration-120 ease-out hover:text-gray-900"
                        title={feed.url}
                      >
                        {domain}
                      </a>
                      {/* On phones the board's name sits here; from 640px it is a tag on the right. */}
                      <span className="shrink-0 sm:hidden">· {prettySourceLabel(source)}</span>
                      {feed.lastError ? (
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-red-600" title={feed.lastError}>
                          <span aria-hidden>·</span>
                          <span aria-hidden className="size-1.5 rounded-full bg-red-500" />
                          Sync failed{failedAgo ? ` · ${failedAgo}` : ""}
                        </span>
                      ) : added ? (
                        <span className="shrink-0" title="Added">· Added {added}</span>
                      ) : null}
                    </p>
                  </div>

                  <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                    <Badge>{prettySourceLabel(source)}</Badge>
                    {feed.capExempt && (
                      <span title="H-1B cap-exempt employer">
                        <Badge>Cap-exempt</Badge>
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton motion="copy" size="sm" label="Copy feed URL" icon={<Copy aria-hidden />} onClick={() => copyToClipboard(feed.url)} />
                    <IconButton motion="delete"
                      size="sm"
                      label="Archive feed"
                      icon={<Archive aria-hidden />}
                      onClick={() => archiveFeed(feed.id)}
                      disabled={busyArchiveId === feed.id}
                    />
                  </div>
                </ListRow>
              );
            })}
          </ListCard>
          {/* Under the last row drawn: the next ones are added when this comes near the window. */}
          {moreFeeds && <div ref={moreFeedsMarker} aria-hidden className="h-px" />}
        </Reveal>

        {/* ═══ ARCHIVED ═══ */}
        {archivedFeeds.length > 0 && (
          <Reveal index={card++}>
            <SectionCard title="Archived history">
              <ul className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                {archivedFeeds.map((feed) => (
                  <li key={feed.id} className="flex min-w-0 items-center justify-between gap-3">
                    <span className="truncate text-sm/6 text-gray-500" title={feed.company}>{feed.company}</span>
                    <ActionButton variant="link" className="shrink-0" aria-label={`Restore ${feed.company}`} onClick={() => restoreFeed(feed.id)}>
                      Restore
                    </ActionButton>
                  </li>
                ))}
              </ul>
            </SectionCard>
          </Reveal>
        )}
      </div>
    </Page>
  );
}
