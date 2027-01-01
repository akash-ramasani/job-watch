/**
 * functions/index.js (Firebase Cloud Functions, 2nd gen, Node 22): every deployed function of JobWatch.
 *
 * Finding jobs
 * - syncJobs (every minute) reads the job boards and writes the new jobs. Only that: a run still going makes the
 *   next one skip. A job is kept until expireAt (sourceUpdatedTs + 3 days; a week-retained job longer), by
 *   Firestore's TTL on "expireAt" of the collection group "jobs", which must stay enabled.
 * - scoreQueuedJobs (a new scoreQueue document) scores the jobs a read found, so a slow model call never delays
 *   the next read; a job at or above the person's minimum moves syncState/applySignal for the extension.
 * - syncHousekeeping (every 2 minutes) does the slow upkeep; dailyAggregationReconciliation (03:00 Pacific)
 *   rebuilds the rollups.
 * - runSyncNow (HTTP, the admin's ID token) forces a run and returns its summary; ?feedIds=a,b&lookbackHours=72
 *   reads just those feeds. rescoreJobs re-scores stored jobs.
 * - Each run is summarised in users/{uid}/syncRuns/{runId}. onFeedWritten keeps the feed list rollup.
 *
 * Applying
 * - The extension asks for a computed application: prepareGreenhouseApplication, prepareAshbyApplication,
 *   prepareLeverApplication, prepareGenericApplication (Workday, Oracle, Rippling and every other board), with
 *   getAutoApplyQueue, tailoredResumeFile (warmed ahead by warmTailoredResume), rescueField, reviewApplication,
 *   freshJobText and workdayReader. mapFormFields is the first version's Ashby mapping, kept as the fallback.
 * - recordApplication and saveApplicationRecord keep the ledger (users/{uid}/applications); sweepApplications
 *   (every 5 minutes) settles the ones that stopped; onApplicationWritten keeps each application's summary
 *   row (lib/appIndex.cjs); retryApplication and applicationCounts serve the pages.
 *
 * The person
 * - parseResume, generateTailoredResume, compileResumePdf, askAssistant.
 * - Sign-in and accounts: registerSession, endSession, checkPhoneRegistered, createExtensionCode,
 *   exchangeExtensionCode, registerExtensionPush, getAdminUsersList, deleteMyAccount.
 *
 * The pure rules live in lib/ (lib/apply/ for applications); this file does the reading and writing.
 */

/* eslint-disable max-len */
/* eslint-disable require-jsdoc */

const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onRequest, onCall, HttpsError } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");
// The module itself (OpenAI + Anthropic SDKs, adapters, pdf tooling) needs
// ~260 MiB at startup, so the 256 MiB default is not enough for any function.
setGlobalOptions({ memory: "512MiB" });
const { onDocumentWritten, onDocumentCreated } = require("firebase-functions/v2/firestore");
const nodeCrypto = require("crypto");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const admin = require("firebase-admin");
const Busboy = require("busboy");
const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");
const { jsonrepair } = require("jsonrepair");

// p-limit CommonJS import fix
const pLimitPkg = require("p-limit");
const extraBoards = require("./lib/boards.cjs");
const { feedCutoffMs, mergeCache, loadCache, saveCache } = require("./lib/feedCache.cjs");
const pipeline = require("./lib/syncPipeline.cjs");
const workdayFront = require("./lib/workdayFront.cjs");
const pLimit = pLimitPkg.default ?? pLimitPkg;

// Admin user — owns the shared job corpus. All other users get personalized
// scores written to their own jobScores subcollection.
const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";

// Claude (Anthropic) runs every AI feature: scoring, the assistant, written answers, tailored resumes, resume
// parsing. OpenAI is only what is used when no real Anthropic key is set (requireAiClient).
//
// The API keys are stored in Google Secret Manager and injected at runtime. Every function that calls a text
// model must include `secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY]` in its options.
const OpenAI = require("openai");
const { claudeChatClient } = require("./lib/claudeClient.cjs");
// Loaded on first use: only the scorer needs it, and it is a heavy module.
let Anthropic = null;
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
// The private half of the extension's push key (lib/extPush.cjs), set once with
// firebase functions:secrets:set JW_PUSH_VAPID_PRIVATE
const JW_PUSH_VAPID_PRIVATE = defineSecret("JW_PUSH_VAPID_PRIVATE");

// Models for every text feature, all on Claude (lib/claudeClient.cjs). Fast: written answers, form mapping,
// resume parsing. Chat: the assistant (multi-step tool use). Override via env (the
// OPENAI_* names are the older ones, still read).
const FAST_MODEL = process.env.FAST_MODEL || process.env.OPENAI_FAST_MODEL || "claude-haiku-5-5";
const CHAT_MODEL = process.env.CHAT_MODEL || process.env.OPENAI_CHAT_MODEL || "claude-haiku-5-5";
// A resume and at most one revision share a cached prompt and account details.
const RESUME_MODEL = process.env.RESUME_MODEL || "claude-haiku-5-5";
const ASSISTANT_HISTORY_TURNS = 30; // messages of conversation the model sees
const ASSISTANT_MESSAGE_MAX_CHARS = 6000;
const ASSISTANT_TOOL_RESULT_MAX_CHARS = 60000;

/**
 * The text-model client every feature uses (`client.chat.completions.create`).
 * With a real Anthropic key it runs on Claude through the Anthropic SDK
 * (lib/claudeClient.cjs); without one it falls back to OpenAI, mapping the
 * Claude model names back to OpenAI's.
 */
function requireAiClient() {
  const claudeKey = (ANTHROPIC_API_KEY.value() || process.env.ANTHROPIC_API_KEY || "").trim();
  if (/^sk-ant-/.test(claudeKey)) {
    if (!Anthropic) Anthropic = require("@anthropic-ai/sdk");
    return claudeChatClient(new Anthropic({ apiKey: claudeKey, maxRetries: 2 }));
  }
  const apiKey = OPENAI_API_KEY.value() || process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("No AI key is configured on the server (ANTHROPIC_API_KEY or OPENAI_API_KEY).");
  }
  const openai = new OpenAI({ apiKey });
  const create = openai.chat.completions.create.bind(openai.chat.completions);
  const gptFor = (m) => (/^claude-haiku/.test(String(m)) ? "gpt-4o-mini" : /^claude-/.test(String(m)) ? "gpt-4o" : m);
  openai.chat.completions.create = (req, opts) => create({ ...req, model: gptFor(req.model) }, opts);
  return openai;
}

// Job scoring (jobFit.assessJobFit) runs on Claude Haiku, with the candidate prefix prompt-cached. If the
// Anthropic key isn't configured the scorer falls back to OpenAI (requireAiClient), so a missing secret never
// stops scoring.
const SCORER_MODEL = process.env.SCORER_MODEL || "claude-haiku-5-5";
let warnedNoAnthropic = false;
function requireScorer() {
  const apiKey = (ANTHROPIC_API_KEY.value() || process.env.ANTHROPIC_API_KEY || "").trim();
  // The secret must exist for deploys to succeed, so it may hold a placeholder
  // ("unset") until a real key is pasted in; only a real key switches scoring.
  if (/^sk-ant-/.test(apiKey)) {
    if (!Anthropic) Anthropic = require("@anthropic-ai/sdk");
    return { client: new Anthropic({ apiKey, maxRetries: 2 }), model: SCORER_MODEL };
  }
  if (!warnedNoAnthropic) { warnedNoAnthropic = true; logger.warn("ANTHROPIC_API_KEY not set to a real key: scoring with OpenAI in place of " + FAST_MODEL); }
  return { client: requireAiClient(), model: FAST_MODEL };
}

const { normalizeToMapLocation } = require("./lib/locationNormalizer.cjs");
const { describeDevice, relayName } = require("./lib/deviceInfo.cjs");
const { tectonicAvailable, validateResumeTex, compileResumeTex } = require("./lib/resumePdf.cjs");
const resumeContent = require("./lib/resumeContent.cjs"); // the resume prompt's answer held to its counts, bold and projects
const { chooseResumeLocation } = require("./lib/resumeLocation.cjs");
const jobPlace = require("./lib/jobPlace.cjs");
const appIndex = require("./lib/appIndex.cjs");
const { FIT_VERSION, assessJobFit, buildProfileText, profileStampOf, candidateYearsOf, screenedFit, isSoftwareCandidate, recentTitlesOf, PROMPT_VERSION } = require("./lib/jobFit.cjs");
const { familiesForProfile, shouldAssess, targetsKey, FAMILY_IDS } = require("./lib/jobFamilies.cjs");
const { ruleAssessJob, profileSkills, RULE_VERSION } = require("./lib/ruleScore.cjs");
const { eligibilityOf, blockedReason, needsSponsorship, standingOf, restricted } = require("./lib/eligibility.cjs");
const { prepareGreenhouseApplication } = require("./lib/apply/prepare.cjs");
const ledger = require("./lib/apply/ledger.cjs");
const { prepareAshbyApplication } = require("./lib/apply/ashby.cjs");
const { prepareLeverApplication } = require("./lib/apply/lever.cjs");
const { prepareGenericApplication } = require("./lib/apply/generic.cjs");
const { rescueField: rescueFieldPlan } = require("./lib/apply/rescue.cjs");
const { reviewForm } = require("./lib/apply/review.cjs");
const { applicationResume } = require("./lib/apply/applicationResume.cjs");
// A stuck field: one small JSON plan per field, many per application. Haiku.
const RESCUE_MODEL = process.env.RESCUE_MODEL || "claude-haiku-5-5";
// The check of the whole form before Submit: accuracy over cost (about 1-2 cents a form).
const REVIEW_MODEL = process.env.REVIEW_MODEL || "claude-haiku-5-5"; // the check before Submit: Haiku 5.5 (cost, 2026-11-10)
const { postingFromUrl } = require("./lib/apply/postingFromUrl.cjs");
const { sweepApplications: sweepStopped, tabCounts, retryNow: retryApplicationNow } = require("./lib/apply/sweep.cjs");
const { buildQueue: buildAutoApplyQueue, resumeFileName: autoResumeFileName } = require("./lib/apply/autoApply.cjs");
const { createAssistantContext, runTool, toolsForChat, buildSystemPrompt } = require("./lib/assistantTools.cjs");



if (!admin.apps.length) admin.initializeApp();
// Counts the documents each line of this code reads, logged about once a minute (lib/readMeter.cjs).
require("./lib/readMeter.cjs").install();
const db = admin.firestore();
const storageBucket = admin.storage().bucket("greenhouse-jobs-scrapper.firebasestorage.app");

/**
 * ----------------------------
 * CONFIG
 * ----------------------------
 */
const REGION = "us-central1";
// Greenhouse's public board API rate-limits callers from 2026-12-05: each run
// reads a share of its boards under a self-adjusting budget (lib/hostBudget.cjs).
const hostBudget = require("./lib/hostBudget.cjs");
const ghLimiter = pLimit(hostBudget.cfgFor("greenhouse").concurrency);
const feedDiff = require("./lib/feedDiff.cjs");
const jdExtract = require("./lib/jdExtract.cjs");
const { withDerivedStatus } = require("./lib/apply/derivedStatus.cjs");
const boardSchedule = require("./lib/boardSchedule.cjs");
const staleReread = require("./lib/staleReread.cjs");
const ghDetailLimiter = pLimit(4);
// Detail requests for one board in one run. 2026-12-05: 40 a 2-minute run →
// 20 a one-minute run (the same rate; the rest of a burst waits for the next runs).
const GH_DETAIL_MAX = 20;
// The read runs every minute (exports.syncJobs). It reads boards
// and writes jobs, nothing else: scoring is handed to exports.scoreQueuedJobs
// through scoreQueue/{id}, and the slow upkeep runs in exports.syncHousekeeping.
const READ_CADENCE_MS = 60 * 1000;
// A scheduled read stops asking boards after this long (the rest are read
// first on the next run), so a run ends inside its minute.
const READ_FETCH_BUDGET_MS = 42 * 1000;
// The sync lock of a scheduled read: a little over the function's timeout, so
// a run that died frees the lock in 3 minutes, not 9.5.
const READ_TIMEOUT_S = 170;
const READ_LOCK_MS = 175 * 1000;
// Sources auto-apply does not work from keep the 2-minute rate they had:
// a feed of theirs read less than this long ago waits for the next run.
const SLOW_SOURCE_GAP_MS = 100 * 1000;
// New jobs wait at most this long, mid-run, before they are put on the Jobs
// page lists and handed to the scorer (a "wave"); the run's end sends the rest.
// The functions an application waits on keep one instance running (the owner, 2026-12-10: speed before cost). A
// function not called for a while took about 3 s to start (2.7 to 3.3 s measured), and an application calls the
// queue, the start record, the answers, the resume and the review one after another: up to 10 s of an application
// was functions waking up. About $8 a month each while idle.
const HOT = { minInstances: 1 };
// 2026-12-10: 10 s → 3 s (a new job waited up to 10 s in the run before it was written and scored).
// 2026-12-28: 3 s → 1 s, and a new job of the owner's job types does not wait at all (its board's wave runs at
// once, see `urgent` in the run). The wait only saved writes, which cost nothing on the server's own database.
const WAVE_MS = 1000;
// How often a run looks in the Workday inbox again while it reads the boards (syncUserRecentJobs lateInbox).
const LATE_INBOX_MS = 2000;
const FEED_CONCURRENCY = 120; // 2026-11-11: 15 → 120; the run waits on the boards' responses, so more at once is what shortens it

const RECENT_WINDOW_MINUTES = 20;
const BACKLOG_MS = 100 * 1000; // re-scoring per housekeeping run (every 2 minutes)
const TTL_DAYS = 3;

// Job scoring (functions/lib/jobFit.cjs). Each assessment is one ~3-5 s model
// call; a few in flight keeps a full run inside the function's 540 s limit.
// 2026-12-28: 4 -> 8. A batch with more than 4 jobs for the AI made the fifth wait a whole call (about 2.3 s on
// the server) before its own began; the 540 s limit is gone with Cloud Functions.
const SCORING_CONCURRENCY = 8;
// Across every account in this process (2026-12-29). The limit above is made for each account in each batch, so
// with N accounts scored at once (and the backlog beside them) the AI saw up to N x 8 calls at a time and
// answered with refusals, each tried again up to twelve times. One gate for all of them; the owner alone never
// reaches it (8 for new jobs and 8 for the backlog).
const AI_MAX_IN_FLIGHT = 24;
const aiGate = pLimit(AI_MAX_IN_FLIGHT);
// Accounts scored at the same time for one batch of new jobs. The owner's goes beside these, first.
const SCORE_USERS_AT_ONCE = 8;
// Share of jobs skipped by the job-type filter that get a full assessment
// anyway, to measure what the filter misses (settings/scoring.audit*).
const AUDIT_PERCENT = 3;
// Hybrid scoring: every job gets the free rule score (ruleScore.cjs); the AI
// assessment runs only where the rule score says it's worth it (rule.aiWorthy:
// score ≥ 40, or the rule score is unsure). Measured on 1,535 AI-scored jobs:
// keeps 351/351 AI 80+ and 647/653 AI 60+; about 2/3 of matching jobs go on.
const RULE_FIT_VERSION = `rule-${RULE_VERSION}`;
const SYNC_RUN_TTL_DAYS = 30; // syncRuns docs expire via the TTL policy on expireAt
const SYNC_TIME_BUDGET_MS = 470 * 1000; // leave room for aggregation rebuilds after scoring
// Jobs per user per sync run. Most are sorted out by job type for free; the
// AI calls among them are bounded by the run's time budget.
const BACKLOG_MAX_PER_RUN = 400;
// A score this low means "different field". A resume edit rarely changes
// that, so those jobs aren't rescored when only the profile changed.
const SKIP_RESCORE_BELOW = 15;
const MAX_SCORING_ATTEMPTS = 3; // per job per resume version, then give up
const NO_DESCRIPTION = "Couldn't read the job description.";

/** Job types this user wants scored: their saved choice, else read from their resume. */
function jobTypesFor(profile, prefs) {
  const saved = Array.isArray(prefs?.jobTypes) ? prefs.jobTypes.filter((f) => FAMILY_IDS.includes(f) || f === "engineering_general") : [];
  return saved.length ? saved : familiesForProfile(profile);
}

/** Same posting (company + title + description) → same assessment. */
function jobSignature(job) {
  const desc = String(job.fullDescription || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (desc.length < 200) return null;
  const title = String(job.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return nodeCrypto.createHash("sha1").update(`${job.companyKey || ""}|${title}|${desc.slice(0, 4000)}`).digest("hex").slice(0, 20);
}

/** Deterministic ~AUDIT_PERCENT% sample of (user, job) pairs. */
function auditPick(userId, jobId) {
  return nodeCrypto.createHash("sha1").update(`${userId}|${jobId}`).digest()[0] % 100 < AUDIT_PERCENT;
}
// OpenAI: insufficient_quota. Anthropic: 400 "Your credit balance is too low".
const isOutOfCredits = (err) => err?.code === "insufficient_quota" || /no credits remaining|insufficient_quota|exceeded your current quota|credit balance is too low|reached your specified API usage limits?/i.test(err?.message || "");

// ID-tracked sources (Workday, Oracle Recruiting Cloud): new jobs are detected
// by req ID against users/{uid}/feedState/{feedId} instead of by the
// RECENT_WINDOW cutoff — Workday's list has no timestamps at all, and ID
// tracking never misses a posting when a run is late. Shared caps keep
// sync + scoring inside the 540 s budget no matter how many such feeds exist.
const ID_SOURCE_MAX_AGE_DAYS = TTL_DAYS; // never write a posting older than this
const ID_SOURCE_MAX_NEW_PER_FEED = 15; // per run; the rest stays unseen and drains next run
const ID_SOURCE_MAX_NEW_PER_RUN = 150; // across all ID-tracked feeds
const ID_SOURCE_MAX_PAGES = 25; // safety stop when walking a list newest-first
const ID_SOURCE_SEEN_RETENTION_DAYS = 45; // prune feedState entries first seen before this

// Workday rate-limits bursty clients (HTTP 429 for a few minutes), so all
// Workday HTTP goes through one limiter. 20 is a hard cap on the list page size.
// 2026-11-12: 4 -> 12. All 469 tenants' first page took 95 s at 4 at once and
// 33 s at 12, with no 429s; Workday was most of each run's fetch time.
// 2026-11-18: 12 -> 2, and a slice per run (WORKDAY_PER_RUN): from Nov 15 Workday
// answered the sync's bursts with 429 and read 21 of 470 tenants in 48 hours.
// 2026-12-28: 2 -> 4. The server now calls only the companies that answer it
// (lib/syncPipeline.cjs, "Workday from the server"), each once a run.
const WORKDAY_CONCURRENCY = 4;
// Companies the server has not tried yet (or not for a week), per run: one request each.
const WORKDAY_PROBES_PER_RUN = 20;
// Tenants read per scheduled run, the longest unread first (syncState/workday):
// ~470 tenants at 40 a run, a run every ~2 minutes, is each one about every 25 minutes.
// 2026-12-05: 40 a 2-minute run -> 20 a one-minute run (the same rate).
const WORKDAY_PER_RUN = 20;
const FEED_FETCH_TIMEOUT_MS = 20 * 1000;
// 2026-11-16: Workday answered most tenants with 429 from Nov 15 ~2 PM PT. Each
// 429 slept in a Workday slot (5 s, 10 s, 15 s) and nothing ended the fetch, so
// every run outlived its 9 minutes and was killed before it wrote a job ("Jobs
// added 0"), while the killed run kept calling Workday. Now the fetch has its
// own time budget, and a 429 stops every Workday call for a few minutes; the
// boards not read are read from where they left off on the next run.
const FETCH_BUDGET_MS = 300 * 1000;
const WORKDAY_COOLDOWN_MS = 4 * 60 * 1000;
const fetchGate = { deadline: Infinity, workdayCoolUntil: 0 };
/** A board left for the next run (time is up, or Workday is rate-limiting): not a feed error. */
function deferErr(msg) { const e = new Error(msg); e.code = "JW_DEFER"; return e; }
function gateCheck() { if (Date.now() > fetchGate.deadline) throw deferErr("this run's fetch time is up"); }
const WORKDAY_PAGE_SIZE = 20;

// Oracle Recruiting Cloud (Oracle, JPMorgan Chase, Goldman Sachs, Dell, Ford…):
// GET hcmRestApi list newest-first, up to 200 per page, with an exact country
// code per row. 100 keeps responses small.
const ORACLE_CONCURRENCY = 4;
const ORACLE_PAGE_SIZE = 100;

/**
 * Allowed origins for CORS. Set ALLOWED_ORIGINS env var as comma-separated list
 * to override (e.g. your Vercel domain). Localhost is always included for dev.
 */
const CORS_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
  : [
    "https://greenhouse-jobs-scrapper.web.app",
    "https://greenhouse-jobs-scrapper.firebaseapp.com",
    "https://jobwatch.akashramasani.com",
    "https://greenhouse-jobs-scrapper.vercel.app",
    "http://localhost:5173",
    "http://localhost:4173",
  ];

/**
 * Verify a Firebase ID token from the Authorization header.
 * Throws with a 401-friendly error if missing or invalid.
 * Returns the decoded token (uid, email, etc.)
 *
 * NOTE: We do NOT use checkRevoked=true here. Firebase's revokeRefreshTokens
 * invalidates ALL tokens for a user — including the new session that just
 * called registerSession. That would block the new device's own API calls.
 * Instead, we enforce single-session at the application layer via the
 * X-Session-Token header (verifySessionToken), which is precise and safe.
 */
async function verifyToken(req) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    const err = new Error("Missing or invalid Authorization header.");
    err.statusCode = 401;
    throw err;
  }
  const idToken = authHeader.slice(7);
  try {
    const decoded = await admin.auth().verifyIdToken(idToken);

    // Enforce single-session on API layer via custom session token header
    await verifySessionToken(req, decoded.uid);

    return decoded;
  } catch (e) {
    if (e.code === "SESSION_EJECTED") throw e;
    const err = new Error("Invalid or expired token. Please log in again.");
    err.statusCode = 401;
    throw err;
  }
}

/**
 * ----------------------------
 * EXTENSION AUTH FLOW
 * ----------------------------
 *
 * Enterprise pattern:
 *   1. Web app user (already logged in) hits /extension-auth page.
 *   2. Page calls createExtensionCode — server creates a 10-second one-time code
 *      stored in Firestore: extensionAuthCodes/{code} = { uid, expiresAt }.
 *   3. Page redirects to https://<ext-id>.chromiumapp.org/callback?code=<code>
 *   4. Extension background intercepts redirect, extracts code.
 *   5. Extension calls exchangeExtensionCode — server validates + deletes code,
 *      mints a Firebase Custom Token, returns it.
 *   6. Extension signs in with signInWithCustomToken → gets its own idToken + refreshToken.
 *
 * Security:
 *   - Codes expire in 10 seconds (server-enforced) and are single-use.
 *   - Extension never sees the user's password or web session cookie.
 *   - Custom tokens are short-lived (1 hour) and auto-refreshed.
 */

exports.createExtensionCode = onRequest(
  { region: REGION, maxInstances: 10, cors: CORS_ORIGINS },
  async (req, res) => {
    try {
      const decoded = await verifyToken(req);
      const uid = decoded.uid;

      // Generate a cryptographically random 32-byte hex code
      const crypto = require("crypto");
      const code = crypto.randomBytes(32).toString("hex");

      // Store in Firestore — expires in 10 seconds
      await db.collection("extensionAuthCodes").doc(code).set({
        uid,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: new Date(Date.now() + 10_000), // 10s TTL
      });

      res.json({ ok: true, code });
    } catch (err) {
      res.status(err.statusCode || 500).json({ ok: false, error: err.message });
    }
  }
);

exports.exchangeExtensionCode = onRequest(
  { region: REGION, maxInstances: 10, cors: true }, // extension calls this — allow any origin
  async (req, res) => {
    try {
      const { code } = req.body;
      if (!code || typeof code !== "string") {
        return res.status(400).json({ ok: false, error: "Missing code." });
      }

      const ref = db.collection("extensionAuthCodes").doc(code);
      // Read and delete in one transaction: two requests racing with the same
      // code can no longer both get a token (one-time use, 2026-11-13).
      const data = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        tx.delete(ref);
        return snap.data();
      });

      if (!data) {
        return res.status(401).json({ ok: false, error: "Invalid or expired code." });
      }

      const { uid, expiresAt } = data;

      // Validate expiry
      if (expiresAt.toDate() < new Date()) {
        return res.status(401).json({ ok: false, error: "Code expired." });
      }

      // Mint a Firebase Custom Token for the extension
      const customToken = await admin.auth().createCustomToken(uid, {
        source: "extension",
      });

      res.json({ ok: true, customToken });
    } catch (err) {
      logger.error("exchangeExtensionCode error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  }
);

/**
 * ----------------------------
 * SINGLE-SESSION ENFORCEMENT
 * ----------------------------
 *
 * Enterprise-grade "one login at a time" security.
 *
 * How it works:
 *   1. Client calls registerSession immediately after signInWithEmailAndPassword.
 *   2. Server generates a cryptographic session token, captures IP + user-agent,
 *      and writes { activeSession: { token, ip, ua, registeredAt } } to the user doc.
 *   3. Server revokes ALL existing Firebase refresh tokens for the user — this
 *      forces old sessions to fail on their next token refresh (~1h max).
 *   4. Client stores the token in sessionStorage and opens a Firestore onSnapshot
 *      listener on users/{uid}.
 *   5. If activeSession.token changes (because the user logged in on another device),
 *      every OTHER tab/device detects the mismatch and auto-signs out.
 *   6. The NEW login always wins — the latest registerSession call ejects all others.
 *
 * Security layers (defense in depth):
 *   Layer 1: Firestore realtime listener → sub-second client-side ejection
 *   Layer 2: Refresh token revocation → old sessions can't renew auth (within 1h)
 *   Layer 3: Session token header validation → API calls fail for stale sessions
 *   Layer 4: Heartbeat polling → catches network-delayed ejections
 *   Layer 5: Session audit log → full history in users/{uid}/sessionHistory
 */
/**
 * Is this phone number linked to a registered account? The login page asks
 * before sending an OTP, so unknown numbers never receive a code or create a user.
 */
exports.checkPhoneRegistered = onCall({ region: REGION, maxInstances: 10, enforceAppCheck: false }, async (request) => {
  const phone = String(request.data?.phone || "").trim();
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) throw new HttpsError("invalid-argument", "Enter the number in international format, e.g. +1 415 555 0123.");
  try {
    const user = await admin.auth().getUserByPhoneNumber(phone);
    const profile = await db.collection("users").doc(user.uid).get();
    const deactivated = profile.exists && profile.get("accountStatus") === "deactivated";
    return { registered: Boolean(user.email) && !user.disabled && !deactivated };
  } catch (err) {
    if (err?.code === "auth/user-not-found") return { registered: false };
    logger.error("checkPhoneRegistered error:", err);
    throw new HttpsError("internal", "Could not check the phone number.");
  }
});

/**
 * Delete my account (Settings → Danger zone): everything the account holds, at once (lib/accountDeletion.cjs).
 * The person types their email (or phone number) to confirm; the server checks it again. The owner's account runs
 * the shared job feeds and cannot be deleted here.
 */
exports.deleteMyAccount = onCall({ region: REGION, maxInstances: 5, timeoutSeconds: 300, memory: "512MiB", enforceAppCheck: false }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to delete your account.");
  if (uid === ADMIN_UID) throw new HttpsError("failed-precondition", "This account runs JobWatch's shared job feeds and can't be deleted from Settings.");
  const accountDeletion = require("./lib/accountDeletion.cjs");
  const user = await admin.auth().getUser(uid);
  if (!accountDeletion.confirmed(user, request.data?.confirm)) throw new HttpsError("invalid-argument", `Type ${accountDeletion.confirmTextOf(user)} to confirm.`);
  try {
    const done = await accountDeletion.deleteAccount({ db, auth: admin.auth(), bucket: storageBucket, uid, log: (...a) => logger.warn("deleteMyAccount:", ...a) });
    logger.info("deleteMyAccount: deleted", { uid, ...done });
    return { ok: true };
  } catch (err) {
    logger.error("deleteMyAccount failed", { uid, error: err?.message });
    throw new HttpsError("internal", "Your account could not be deleted. Nothing more was removed; try again.");
  }
});

exports.registerSession = onRequest(
  { region: REGION, maxInstances: 10, cors: CORS_ORIGINS },
  async (req, res) => {
    if (req.method !== "POST") {
      return res.status(405).json({ ok: false, error: "POST only" });
    }

    try {
      const decoded = await verifyToken(req);
      const uid = decoded.uid;

      // A phone number that isn't linked to a registered (email) account gets no
      // session and no user document; the login page deletes the stray Auth user.
      if (!decoded.email && decoded.phone_number) {
        return res.status(403).json({ ok: false, error: "This phone number is not linked to any account." });
      }

      const crypto = require("crypto");
      const sessionToken = crypto.randomBytes(32).toString("hex");

      // Extract client IP — supports proxies (Cloudflare, Firebase Hosting, etc.)
      const ip =
        req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
        req.headers["x-real-ip"] ||
        req.connection?.remoteAddress ||
        "unknown";

      const userAgent = req.headers["user-agent"] || "";

      // ── Device: the user-agent plus what the browser reports about itself (lib/deviceInfo.cjs) ──
      const device = describeDevice(userAgent, req.body?.device, { extension: decoded.source === "extension" });
      const { browser, browserVersion, os, osVersion, deviceType, model, label, fingerprint, deviceId } = device;

      // ── Location detection via GeoIP ── (a privacy relay's city is only roughly where the person is)
      let locationStr = null;
      let network = "";
      if (ip && ip !== "unknown" && ip !== "127.0.0.1" && ip !== "::1") {
        try {
          const geoRes = await fetch(`http://ip-api.com/json/${ip}?fields=status,country,regionName,city,isp,org,as,proxy`);
          const geo = await geoRes.json();
          if (geo.status === "success") {
            const parts = [geo.city, geo.regionName, geo.country].filter(Boolean);
            if (parts.length > 0) locationStr = parts.join(", ");
            network = relayName(geo);
          }
        } catch (e) {
          logger.warn(`registerSession: GeoIP lookup failed for ${ip}: ${e.message}`);
        }
      }

      const userRef = db.collection("users").doc(uid);
      const historyRef = userRef.collection("sessionHistory").doc();
      const sessionData = {
        token: sessionToken,
        historyId: historyRef.id,
        deviceId: deviceId || null,
        fingerprint,
        ip,
        location: locationStr,
        network: network || null,
        userAgent: userAgent.slice(0, 300),
        browser,
        browserVersion: browserVersion || null,
        os,
        osVersion: osVersion || null,
        model: model || null,
        label,
        deviceType,
        registeredAt: admin.firestore.FieldValue.serverTimestamp(),
        version: Date.now(),
      };

      // ── Write new session to Firestore FIRST ──
      // One computer and one phone/tablet at a time (2026-12-09, the owner: signing in on the phone signed the laptop
      // out): a login replaces the session of its own kind, and any session of this same device (its stored id or
      // fingerprint), whatever kind it was filed under. activeSession stays the newest, for display.
      const kind = sessionKind(deviceType);
      const sameDevice = (x) => (deviceId && x?.deviceId === deviceId) || (fingerprint && x?.fingerprint === fingerprint);
      // lastLogin: where and on what the person last signed in, kept after they sign out (the Users page shows it;
      // the owner, 2026-12-12). lastSeenAt: the page's own heartbeat keeps it current (src/hooks/usePresence.ts).
      const lastLogin = { at: admin.firestore.FieldValue.serverTimestamp(), location: locationStr, network: network || null, label, deviceType };
      // Read and write the session list in one transaction. Signing out and straight back in on one tab runs
      // endSession and this together; each read the list, changed it and wrote it back, and endSession's later write
      // put back the list it had read, without this new session: the tab saw its own session gone and showed
      // "You've been signed out", naming the phone, the only session left (the owner, 2026-12-13).
      let replaced = [];
      await db.runTransaction(async (tx) => {
        const before = (await tx.get(userRef)).data() || {};
        const current = { ...(before.activeSessions || {}) };
        const prev = before.activeSession;
        if (prev?.token && !Object.values(current).some((x) => x?.token === prev.token)) current[sessionKind(prev.deviceType)] ||= prev;
        const sessions = {};
        replaced = [];
        for (const [k, x] of Object.entries(current)) {
          if (!x?.token) continue;
          if (k === kind || sameDevice(x)) replaced.push(x);
          else sessions[k] = x;
        }
        sessions[kind] = sessionData;
        tx.set(userRef, { activeSession: sessionData, activeSessions: sessions, lastLogin, lastSeenAt: admin.firestore.FieldValue.serverTimestamp() }, { mergeFields: ["activeSession", "activeSessions", "lastLogin", "lastSeenAt"] });
      });

      // ── LAYER 5: Audit log ──
      const deviceInfo = { browser, os, deviceType, location: locationStr };
      await historyRef.set({
        action: "login",
        sessionToken: sessionToken.slice(0, 8) + "…",
        deviceId: deviceId || null,
        fingerprint,
        label,
        model: model || null,
        browserVersion: browserVersion || null,
        osVersion: osVersion || null,
        network: network || null,
        ip,
        location: locationStr, // top level
        deviceInfo,            // nested — read by the Settings page (src/views/Settings.tsx, Login history)
        browser,               // top-level for backwards compat
        os,
        deviceType,
        userAgent: userAgent.slice(0, 200),
        loginAt:   admin.firestore.FieldValue.serverTimestamp(),
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
      });
      // The sessions this sign-in replaced end now, in their own history rows.
      // Two tabs of one browser signing in together register twice: the earlier row of this same device, seconds
      // old, is removed rather than shown as replaced.
      const twin = (x) => deviceId && x.deviceId === deviceId && Date.now() - (Number(x.version) || 0) < 60_000 && x.historyId;
      await Promise.all(replaced.map((x) => twin(x)
        ? userRef.collection("sessionHistory").doc(x.historyId).delete().catch(() => {})
        : endHistoryRow(userRef, x, { endReason: "replaced", endedBy: label })));

      logger.info(`registerSession: uid=${uid} ip=${ip} device=${deviceType} ${label} replaced=${replaced.length}`);

      res.json({
        ok: true,
        sessionToken,
        device: { browser, deviceType, label, ip: ip.slice(0, 3) + "***" },
      });
    } catch (err) {
      logger.error("registerSession error:", err);
      res.status(err.statusCode || 500).json({ ok: false, error: err.message });
    }
  }
);


/** The kind of device a session belongs to: one of each may be signed in at once. */
function sessionKind(deviceType) {
  return /mobile|tablet/i.test(String(deviceType || "")) ? "mobile" : /extension/i.test(String(deviceType || "")) ? "extension" : "desktop";
}
/** Is this token one of the user's live sessions? True when no session is recorded yet. */
/** Mark the history row of a session that ended: signed out here, or replaced by a newer sign-in. */
async function endHistoryRow(userRef, session, fields) {
  try {
    let ref = session?.historyId ? userRef.collection("sessionHistory").doc(session.historyId) : null;
    if (!ref && session?.token) {
      const q = await userRef.collection("sessionHistory").where("sessionToken", "==", session.token.slice(0, 8) + "…").limit(1).get();
      ref = q.empty ? null : q.docs[0].ref;
    }
    if (ref) await ref.set({ ...fields, endedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  } catch (e) {
    logger.warn(`endHistoryRow: ${e.message}`);
  }
}

/**
 * Sign-out on this device: its session leaves the live list (the other device stays signed in) and its history row
 * says "Signed out". Called by the page just before Firebase signs it out.
 */
exports.endSession = onRequest(
  { region: REGION, maxInstances: 10, cors: CORS_ORIGINS },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ ok: false, error: "POST only" });
    try {
      // The page sends a plain-text body (no preflight, keepalive): { idToken, sessionToken }.
      let body = req.body && Object.keys(req.body).length ? req.body : req.rawBody;
      if (typeof body === "string" || Buffer.isBuffer(body)) { try { body = JSON.parse(String(body)); } catch { body = {}; } }
      if (body?.idToken && !req.headers.authorization) req.headers.authorization = `Bearer ${body.idToken}`;
      const decoded = await verifyToken(req);
      const token = String(body?.sessionToken || "");
      if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ ok: false, error: "No session." });
      const userRef = db.collection("users").doc(decoded.uid);
      // One transaction, as registerSession's: a sign-in on this same tab a moment later must not be written over
      // by this sign-out's copy of the list (2026-12-13). Only this token leaves; every other session stays.
      let ended = null;
      await db.runTransaction(async (tx) => {
        const data = (await tx.get(userRef)).data() || {};
        const sessions = { ...(data.activeSessions || {}) };
        ended = [data.activeSession, ...Object.values(sessions)].find((x) => x?.token === token) || null;
        for (const [k, x] of Object.entries(sessions)) if (x?.token === token) delete sessions[k];
        const newest = Object.values(sessions).filter((x) => x?.token).sort((x, y) => (y.version || 0) - (x.version || 0))[0] || null;
        const activeSession = data.activeSession?.token === token ? newest : data.activeSession || null;
        tx.set(userRef, { activeSessions: sessions, activeSession }, { mergeFields: ["activeSessions", "activeSession"] });
      });
      await endHistoryRow(userRef, ended || { token }, { endReason: "signed out" });
      res.json({ ok: true });
    } catch (err) {
      logger.error("endSession error:", err);
      res.status(err.statusCode || 500).json({ ok: false, error: err.message });
    }
  }
);

function sessionTokenLive(userData, token) {
  const all = [userData?.activeSession, ...Object.values(userData?.activeSessions || {})].map((x) => x?.token).filter(Boolean);
  return !all.length || all.includes(token);
}

/**
 * Validate that a request's session token matches the user's active session.
 * Call this from any authenticated endpoint to enforce single-session on the API layer.
 *
 * Returns true if valid (or if no session enforcement header is present — graceful).
 * Throws 401 if the session token is present but doesn't match.
 */
async function verifySessionToken(req, uid) {
  const sessionToken = req.headers["x-session-token"];
  if (!sessionToken) return true; // Graceful — old clients may not send it yet

  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists) return true;

  if (!sessionTokenLive(userSnap.data(), sessionToken)) {
    const err = new Error("Session expired. You have been signed out because another login was detected.");
    err.statusCode = 401;
    err.code = "SESSION_EJECTED";
    throw err;
  }
  return true;
}


/**
 * ----------------------------
 * LOCATION FILTER CONSTANTS
 * ----------------------------
 */
const US_STATES = [
  "Alabama", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "District of Columbia", "Florida", "Georgia",
  "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maryland", "Massachusetts", "Michigan", "Minnesota",
  "Missouri", "Nebraska", "Nevada", "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "Oklahoma",
  "Pennsylvania", "Rhode Island", "Tennessee", "Texas", "Utah", "Virginia", "Washington", "Wisconsin",
];

const US_STATE_ABBREVIATIONS = [
  "AL", "AZ", "AR", "CA", "CO", "CT", "DC", "FL", "GA", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
  "MD", "MA", "MI", "MN", "MO", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "OK", "PA", "RI", "TN",
  "TX", "UT", "VA", "WA", "WI",
];

const ALL_STATE_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
  "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
  "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

const US_CITIES = [
  "Albuquerque", "Anaheim", "Ann Arbor", "Arlington", "Atlanta", "Austin", "Bakersfield", "Baltimore", "Baton Rouge", "Bellevue",
  "Birmingham", "Boise", "Boston", "Boulder", "Brooklyn", "Buffalo", "Burbank", "Cambridge", "Charlotte", "Chicago", "Cincinnati",
  "Cleveland", "Colorado Springs", "Columbus", "Dallas", "Dayton", "Denver", "Des Moines", "Detroit", "Durham", "El Paso",
  "Fort Collins", "Fort Lauderdale", "Fort Myers", "Fort Worth", "Fresno", "Grand Rapids", "Greensboro", "Greenville",
  "Hartford", "Henderson", "Hoboken", "Houston", "Huntsville", "Indianapolis", "Irvine", "Jacksonville", "Jersey City",
  "Kansas City", "Las Vegas", "Lincoln", "Little Rock", "Long Beach", "Los Angeles", "Louisville", "Madison", "Memphis", "Mesa",
  "Miami", "Milwaukee", "Minneapolis", "Mountain View", "Nashville", "Naples", "New Haven", "New Orleans", "New York", "Newark",
  "Norfolk", "Oakland", "Oklahoma City", "Omaha", "Orlando", "Palo Alto", "Panama City", "Pensacola", "Philadelphia", "Phoenix",
  "Pittsburgh", "Plano", "Portland", "Providence", "Provo", "Raleigh", "Redmond", "Reston", "Richmond", "Riverside", "Rochester",
  "Round Rock", "Sacramento", "Salt Lake City", "San Antonio", "San Diego", "San Francisco", "San Jose", "San Mateo", "Santa Ana",
  "Santa Clara", "Santa Fe", "Sarasota", "Scottsdale", "Seattle", "Silver Spring", "Spokane", "St. Louis", "St. Paul",
  "St. Petersburg", "Sugar Land", "Sunnyvale", "Syracuse", "Tallahassee", "Tampa", "Tempe", "The Woodlands", "Tucson", "Tulsa",
  "Tysons", "Virginia Beach", "Washington", "West Palm Beach", "Wichita",
];

const REMOTE_US_ONLY = [
  "US-Remote", "US Remote", "US (Remote)", "United States - Remote", "Remote US", "Remote USA", "Remote-USA",
  "Remote in United States", "Remote in the US", "Remote - USA", "Remote - US: All locations", "Remote - US: Select locations",
  "Anywhere in the United States", "United States", "US",
];

const NORM = {
  states: new Set(US_STATES.map((s) => normalizeText(s))),
  cities: new Set(US_CITIES.map((s) => normalizeText(s))),
  remote: new Set(REMOTE_US_ONLY.map((s) => normalizeText(s))),
  abbr: new Set(US_STATE_ABBREVIATIONS.map((s) => s.toUpperCase())),
};

const LOCATION_SPLIT_REGEX = /[;|/]+|(?:\s*,\s*)/g;

const NON_US_LOCATION_RE = /\b(afghanistan|albania|algeria|angola|argentina|armenia|australia|austria|azerbaijan|bahrain|bangladesh|belarus|belgium|belize|benin|bolivia|bosnia|botswana|brazil|bulgaria|burkina|burundi|cambodia|cameroon|canada|cape verde|chad|chile|china|colombia|congo|costa rica|croatia|cuba|cyprus|czech|denmark|dominican|ecuador|egypt|el salvador|eritrea|estonia|ethiopia|finland|france|gabon|ghana|greece|guatemala|guinea|haiti|honduras|hungary|iceland|india|indonesia|iran|iraq|ireland|israel|italy|ivory coast|jamaica|japan|jordan|kazakhstan|kenya|kosovo|kuwait|kyrgyzstan|laos|latvia|lebanon|lesotho|liberia|libya|liechtenstein|lithuania|luxembourg|madagascar|malawi|malaysia|mali|malta|mauritania|mauritius|mexico|moldova|mongolia|montenegro|morocco|mozambique|myanmar|namibia|nepal|netherlands|new zealand|nicaragua|niger|nigeria|north korea|norway|oman|pakistan|palestine|panama|paraguay|peru|philippines|poland|portugal|qatar|romania|russia|rwanda|saudi arabia|senegal|serbia|sierra leone|singapore|slovakia|slovenia|somalia|south africa|south korea|south sudan|spain|sri lanka|sudan|sweden|switzerland|syria|taiwan|tajikistan|tanzania|thailand|togo|tunisia|turkey|turkmenistan|uganda|ukraine|united arab emirates|uae|united kingdom|uruguay|uzbekistan|venezuela|vietnam|yemen|zambia|zimbabwe|europe|european|emea|latam|apac|mena|apj)\b/i;

/**
 * =====================================================================================
 * 1) SCHEDULED: the read, every minute (a run still going makes the next one skip)
 * =====================================================================================
 */
exports.syncJobs = onSchedule(
  {
    region: REGION,
    // 2026-11-11: every 5 → every 2 minutes. 2026-12-05: every minute, and the
    // run only reads boards and writes jobs (about 30-45 s): scoring happens in
    // exports.scoreQueuedJobs, upkeep in exports.syncHousekeeping, so nothing
    // slow can make the next read skip. Host budgets are rates
    // (lib/hostBudget.cjs), so the cadence does not change what a host is asked.
    schedule: "every 1 minutes",
    timeZone: "America/Los_Angeles",
    timeoutSeconds: READ_TIMEOUT_S,
    // 2026-11-11: 1 vCPU (the 1 GiB default is 0.58). 2 vCPU was tried: only
    // ~20% faster for ~2.8x the CPU cost; the run waits on the boards, not CPU.
    memory: "1GiB",
    // 2026-12-10: half a CPU was tried for 18 runs and put back. Runs went from a median of 34 s to 44 s (longest
    // 54 s to 61 s, past the minute), and one run put off 315 boards; it would have saved about $10 a month.
    cpu: 1,
    maxInstances: 3,
    secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY],
  },
  async () => {
    // One writer of the job lists at a time: a run still going (or "Sync now",
    // or the nightly rebuild) makes this tick skip.
    const token = await acquireSyncLock("schedule", { holdMs: READ_LOCK_MS });
    if (!token) { logger.info("syncJobs: the previous run is still going; skipping this one"); return; }
    try { await syncAllUsersNow(); } finally { await releaseSyncLock(token); }
  }
);

/**
 * system/syncLock: one writer of the job lists at a time. The scheduled sync,
 * "Sync now" (runSyncNow) and the nightly list rebuild all take it; "Sync
 * now" used to run beside the scheduled sync (almost always running) and
 * the second to write recentJobs/allJobs dropped the first one's new jobs
 * (review, 2026-12-05). Returns a token for releaseSyncLock, or null when
 * still held after waitMs.
 */
async function acquireSyncLock(holder, { holdMs = 9.5 * 60 * 1000, waitMs = 0 } = {}) {
  const lockRef = db.collection("system").doc("syncLock");
  const token = `${holder}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  const giveUpAt = Date.now() + waitMs;
  for (;;) {
    const got = await db.runTransaction(async (tx) => {
      const lk = await tx.get(lockRef);
      const until = lk.exists ? lk.data()?.lockedUntil?.toMillis?.() || 0 : 0;
      if (until > Date.now()) return false;
      tx.set(lockRef, { lockedUntil: admin.firestore.Timestamp.fromMillis(Date.now() + holdMs), startedAt: admin.firestore.Timestamp.now(), holder, token });
      return true;
    });
    if (got) return token;
    if (Date.now() + 5000 > giveUpAt) return null;
    await new Promise((r) => setTimeout(r, 5000));
  }
}

/** Frees the lock if this holder still has it (a lock that timed out may be someone else's now). */
async function releaseSyncLock(token) {
  if (!token) return;
  const lockRef = db.collection("system").doc("syncLock");
  await db.runTransaction(async (tx) => {
    const lk = await tx.get(lockRef);
    if (lk.exists && lk.data()?.token && lk.data().token !== token) return;
    tx.set(lockRef, { lockedUntil: admin.firestore.Timestamp.fromMillis(0) }, { merge: true });
  }).catch(() => {});
}

async function syncAllUsersNow() {
  {
    const now = admin.firestore.Timestamp.now();
    const recentCutoff = admin.firestore.Timestamp.fromDate(
      new Date(Date.now() - RECENT_WINDOW_MINUTES * 60 * 1000)
    );

    const userIds = await listUserIdsToProcess();

    for (const userId of userIds) {
      const startedAt = admin.firestore.Timestamp.now();
      const runId = String(startedAt.toMillis());
      const runRef = db.collection("users").doc(userId).collection("syncRuns").doc(runId);

      await runRef.set(
        {
          ok: true,
          userId,
          source: "syncJobs",
          expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + SYNC_RUN_TTL_DAYS * 86400000),
          runType: "scheduled",
          status: "RUNNING",
          startedAt,
          ranAt: startedAt,
          recentCutoffIso: recentCutoff.toDate().toISOString(),

        },
        { merge: true }
      );

      try {
        const summary = await syncUserRecentJobs({ userId, now, recentCutoff, fetchBudgetMs: READ_FETCH_BUDGET_MS });

        const finishedAt = admin.firestore.Timestamp.now();
        const durationMs = finishedAt.toMillis() - startedAt.toMillis();

        await runRef.set(
          {
            scoreQueued: summary.scoreQueued ?? 0,
            status: "DONE",
            finishedAt,
            durationMs,

            ok: true,
            scanned: summary.feedsProcessed,
            updated: summary.jobsWritten,
            jobsWritten: summary.jobsWritten,

            // ✅ NEW
            feedsCount: summary.feedsCount,

            // extra breakdown (optional)
            feedsProcessed: summary.feedsProcessed,
            failedFeeds: summary.failedFeeds,
            notModified: summary.notModified ?? null,
            ashby: summary.ashby ?? null,
            workday: summary.workday ?? null,
            fetchMs: summary.fetchMs ?? null,
            jobsFetched: summary.jobsFetched,
            jobsKeptRecent: summary.jobsKeptRecent,
            dropped: summary.dropped || null,
            deferredFeeds: summary.deferredFeeds ?? 0,
            workdayRead: summary.workdayRead ?? 0,
          },
          { merge: true }
        );

        // Send Push Notification
        await sendPushNotification(userId, summary, durationMs);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        logger.error(`Scheduled user sync failed userId=${userId}: ${msg}`);

        const finishedAt = admin.firestore.Timestamp.now();
        const durationMs = finishedAt.toMillis() - startedAt.toMillis();

        await runRef.set(
          {
            ok: false,
            status: "FAILED",
            error: msg,
            finishedAt,
            durationMs,

            // ✅ NEW (still set something predictable)
            feedsCount: 0,
          },
          { merge: true }
        );
      }
    }
  }
}

/**
 * =====================================================================================
 * 1b) SCORING, off the read's path
 * =====================================================================================
 * The read hands each wave of new jobs over as one small document,
 * scoreQueue/{id} = { ownerUid, at, jobs: [{ jobDocId, source, externalId,
 * feedUrl, jobUrl }] }. Its creation starts exports.scoreQueuedJobs, which
 * scores them for the admin, moves the apply signal, then scores them for the
 * other AI-enabled users, and deletes the document. Safe to deliver twice: a
 * run claims the document first (claimedAt), and scoring skips jobs that hold
 * a current score. A scorer that dies leaves its jobs unscored on the Jobs
 * page lists, where exports.syncHousekeeping finds them (rescoreBacklog).
 */
const scoreQueueCol = () => db.collection("scoreQueue");

/** Queues new jobs for the scorer; returns how many. Never throws (the backlog is the net). */
async function enqueueForScoring(ownerUid, jobs) {
  const docs = pipeline.queueDocs(jobs, { ownerUid, atMs: Date.now() });
  let n = 0;
  for (const d of docs) {
    try { await scoreQueueCol().add({ ...d, createdAt: admin.firestore.FieldValue.serverTimestamp() }); n += d.jobs.length; }
    catch (err) { logger.warn(`score queue write failed (${d.jobs.length} job(s); the backlog will score them): ${err?.message || err}`); }
  }
  return n;
}

/**
 * Moves the apply signal (users/{uid}/syncState/applySignal) and tells the extension at once with a silent push
 * (lib/extPush.cjs), so it fetches its queue without reading the signal every second. `fields` are added to the
 * signal (the job that set it off). Never throws.
 */
async function moveApplySignal(uid, fields = {}, why = "apply") {
  await db.collection("users").doc(uid).collection("syncState").doc("applySignal").set(
    { ...fields, at: admin.firestore.FieldValue.serverTimestamp(), n: admin.firestore.FieldValue.increment(1) },
    { merge: true }
  ).catch((err) => logger.warn(`apply signal write failed for ${uid}: ${err?.message || err}`));
  let privateKey = "";
  try { privateKey = JW_PUSH_VAPID_PRIVATE.value(); } catch { /* not bound to this function: the extension's slow check finds it */ }
  const r = await require("./lib/extPush.cjs").pushToExtension(uid, { type: why }, { db, privateKey, log: (...a) => logger.warn("extension push:", ...a) })
    .catch(() => ({ sent: 0, dropped: 0 }));
  if (r.sent || r.dropped) logger.info(`extension push for ${uid} (${why}): sent ${r.sent}${r.dropped ? `, dropped ${r.dropped} gone` : ""}`);
}

/** Scores jobs for one user, then moves their apply signal if one qualifies. */
async function scoreAndSignal(uid, jobs, opts = {}) {
  const collect = [];
  const { marks = null, ...scoreOpts } = opts;
  const scored = await scoreNewJobsForUser(uid, jobs, { ...scoreOpts, collect });
  await writeApplySignal(uid, collect, marks).catch((err) => logger.warn(`apply signal failed for ${uid}: ${err?.message || err}`));
  return scored;
}

/**
 * users/{uid}/syncState/applySignal = { at, jobId, score, n }: moved when a
 * batch of scores holds a job at or above the person's auto-apply minimum on
 * a board auto-apply handles. The extension polls this one document and
 * fetches its queue when it moves. At most one write per scored batch per
 * user; one read (the preferences) only when some score is above zero.
 */
async function writeApplySignal(uid, results, marks = null) {
  if (!pipeline.signalFor(results, 1)) return null;
  const prefs = (await db.collection("users").doc(uid).collection("settings").doc("preferences").get()).data() || {};
  const hits = pipeline.signalHits(results, pipeline.minScoreOf(prefs));
  const hit = hits[0] || null;
  if (!hit) return null;
  // Their tailored resumes start now (exports.warmTailoredResume), before the extension has heard of them.
  const warm = queueResumeWarm(uid, hits.map((h) => h.jobId)).catch(() => {});
  // How long each part took for this job, from the start of the run that found it (ms): its board read, handed
  // to the scorer, picked up, scored, and (in the log) the signal written and pushed. Kept on the signal too.
  const m = marks?.jobs?.[hit.jobId] || null;
  const scoredAt = Date.now();
  const t = m && m.runAt ? { run: m.runAt, read: Math.max(0, (m.readAt || m.runAt) - m.runAt), queued: Math.max(0, (marks.queuedAt || 0) - m.runAt), started: Math.max(0, (marks.startedAt || 0) - m.runAt), scored: Math.max(0, scoredAt - m.runAt) } : null;
  await moveApplySignal(uid, { jobId: hit.jobId, score: hit.score, ...(t ? { t } : {}) }, "apply");
  await warm;
  logger.info(`apply signal for ${uid}: ${hit.jobId} scored ${hit.score}; resume head start for ${Math.min(5, hits.length)} job(s)${t ? `; from the run's start: board read ${t.read} ms, handed to the scorer ${t.queued} ms, scoring began ${t.started} ms, scored ${t.scored} ms, signal sent ${Date.now() - t.run} ms` : ""}`);
  return hit;
}

// AI-enabled users, remembered for 5 minutes per instance (the scorer asks per batch).
let _aiUsers = { at: 0, uids: null };
async function aiEnabledUserIdsCached() {
  if (_aiUsers.uids && Date.now() - _aiUsers.at < 5 * 60 * 1000) return _aiUsers.uids;
  _aiUsers = { at: Date.now(), uids: await listAiEnabledUserIds() };
  return _aiUsers.uids;
}

exports.scoreQueuedJobs = onDocumentCreated(
  {
    document: "scoreQueue/{id}",
    ...HOT,
    region: REGION,
    timeoutSeconds: 540,
    memory: "1GiB",
    cpu: 1,
    // One batch per instance at a time, a few instances: a second wave is
    // scored beside the first, and the model sees at most 4 x SCORING_CONCURRENCY calls.
    concurrency: 1,
    maxInstances: 4,
    retry: false,
    secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY, JW_PUSH_VAPID_PRIVATE],
  },
  async (event) => {
    const ref = scoreQueueCol().doc(event.params.id);
    // Claim it: a second delivery of the same event, or one after the work is done, stops here.
    const data = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const d = snap.data() || {};
      if (!pipeline.canClaim({ claimedAt: d.claimedAt?.toMillis?.() || 0 }, Date.now())) return null;
      tx.update(ref, { claimedAt: admin.firestore.Timestamp.now() });
      return d;
    });
    if (!data) return;
    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    const deadlineMs = Date.now() + 500 * 1000;
    const t0 = Date.now();
    const owner = data.ownerUid || ADMIN_UID;
    let scored = 0;
    if (jobs.length) {
      // When the run that found each job started and when its board was read (lib/syncPipeline.cjs queueDocs), for the signal's timings.
      const marks = { queuedAt: Number(data.at) || 0, startedAt: t0, jobs: Object.fromEntries(jobs.filter((j) => j?.jobDocId && Number(j.runAt) > 0).map((j) => [j.jobDocId, { runAt: Number(j.runAt), readAt: Number(j.readAt) || 0 }])) };
      // The corpus owner and every other AI-enabled user at the same time, each against their own resume
      // (2026-12-28; the others waited for the owner's batch and then for each other).
      const ownerRun = scoreAndSignal(owner, jobs, { deadlineMs, marks }).catch((err) => { logger.error(`scoreQueuedJobs: scoring failed for ${owner}: ${err?.message || err}`); return 0; });
      let ownerMs = 0;
      ownerRun.then(() => { ownerMs = Date.now() - t0; });
      const others = owner === ADMIN_UID ? (await aiEnabledUserIdsCached().catch(() => [])).filter((u) => u !== ADMIN_UID) : [];
      // Eight accounts at a time (they were all started together: every account's job documents in memory at
      // once, and as many database reads waiting on one small pool).
      const usersGate = pLimit(SCORE_USERS_AT_ONCE);
      const [mine] = await Promise.all([
        ownerRun,
        ...others.map((uid) => usersGate(() => scoreAndSignal(uid, jobs, { deadlineMs, marks }).catch((err) => logger.error(`scoreQueuedJobs: fan-out failed for ${uid}: ${err?.message || err}`)))),
      ]);
      scored = mine;
      const waitedMs = t0 - (Number(data.at) || t0);
      logger.info(`scoreQueuedJobs: ${jobs.length} job(s), ${scored} scored for ${owner} in ${ownerMs} ms (waited ${waitedMs} ms in the queue), all users done in ${Date.now() - t0} ms`);
    }
    await ref.delete().catch(() => {});
  }
);

/**
 * =====================================================================================
 * 1c) UPKEEP, on its own schedule
 * =====================================================================================
 * Everything slow that used to ride on the read: re-scoring the Jobs page
 * backlog for every AI-enabled user (a new resume, jobs a dead scorer left
 * behind, scores waiting for the AI), the score rollup repair, old queue
 * documents, and the stage clock. A slow run here only delays its own next run.
 */
exports.syncHousekeeping = onSchedule(
  {
    region: REGION,
    schedule: "every 2 minutes",
    timeZone: "America/Los_Angeles",
    timeoutSeconds: 300,
    memory: "1GiB",
    cpu: 1,
    maxInstances: 1,
    secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY, JW_PUSH_VAPID_PRIVATE],
  },
  async () => {
    const until = Date.now() + BACKLOG_MS;
    // Queue documents nobody finished (a scorer that died, a trigger never
    // delivered): dropped; their jobs are unscored listed jobs, scored below.
    try {
      const old = await scoreQueueCol().where("at", "<", Date.now() - pipeline.QUEUE_KEEP_MS).limit(100).get();
      if (!old.empty) {
        const batch = db.batch();
        old.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        logger.warn(`syncHousekeeping: dropped ${old.size} stale score queue document(s)`);
      }
    } catch (err) { logger.warn(`syncHousekeeping: queue clean-up failed: ${err?.message || err}`); }

    // Listed jobs scored while they were off the lists get their rollup entry back.
    try {
      const { repairScoreRollup } = require("./lib/userJobScores.cjs");
      const { listedJobIds } = require("./lib/recentJobs.cjs");
      const repaired = await repairScoreRollup(ADMIN_UID, await listedJobIds(db, ADMIN_UID), db);
      if (repaired) logger.info(`score rollup repaired for ${ADMIN_UID}: ${repaired} listed jobs`);
    } catch (err) { logger.warn(`score rollup repair failed: ${err?.message || err}`); }

    const uids = await listAiEnabledUserIds().catch(() => [ADMIN_UID]);
    for (const uid of uids) {
      if (Date.now() > until - 5 * 1000) break;
      await rescoreBacklog(uid, { deadlineMs: until }).catch((err) => logger.warn(`rescoreBacklog failed userId=${uid}: ${err?.message || err}`));
    }

    // The stage clock (lib/stageClock.cjs), about every 30 minutes.
    if (new Date().getMinutes() % 30 < 2) {
      try { await require("./lib/stageClock.cjs").updateStageClock(db, ADMIN_UID, { days: 14 }); }
      catch (err) { logger.warn(`stage clock update failed: ${err?.message || err}`); }
    }
  }
);

/**
 * =====================================================================================
 * 2) MANUAL HTTP: Run sync now (admin only)
 * =====================================================================================
 *
 * Trigger (the admin's ID token in the Authorization header; the run is for the admin's feeds):
 * https://us-central1-<PROJECT_ID>.cloudfunctions.net/runSyncNow[?feedIds=a,b&lookbackHours=72]
 */
exports.runSyncNow = onRequest(
  { region: REGION, timeoutSeconds: 540, memory: "1GiB", maxInstances: 3, cors: CORS_ORIGINS, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (req, res) => {
    let decodedToken;
    try {
      decodedToken = await verifyToken(req);
    } catch (err) {
      return res.status(err.statusCode || 401).json({ error: err.message });
    }

    const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";
    if (decodedToken.uid !== ADMIN_UID) {
      return res.status(403).json({ error: "Forbidden: Admin only." });
    }
    const userId = decodedToken.uid;

    // Wait for a running scheduled sync to finish (about 3 minutes) instead
    // of running beside it.
    const lockToken = await acquireSyncLock("runSyncNow", { waitMs: 4 * 60 * 1000 });
    if (!lockToken) return res.status(409).json({ error: "A sync is already running. Try again in a few minutes." });
    try {
      return await runSyncNowLocked(req, res, userId);
    } finally {
      await releaseSyncLock(lockToken);
    }
  }
);

async function runSyncNowLocked(req, res, userId) {
  {
    const startedAt = admin.firestore.Timestamp.now();
    const runId = String(startedAt.toMillis());
    const runRef = db.collection("users").doc(userId).collection("syncRuns").doc(runId);

    const now = admin.firestore.Timestamp.now();
    // Optional: ?feedIds=a,b&lookbackHours=72 syncs just those feeds and takes
    // jobs updated in the last N hours (max 72, the job TTL) — used to bring in
    // current openings when a feed is added or repointed.
    const onlyFeedIds = String(req.query.feedIds || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 100);
    const lookbackHours = Math.min(72, Math.max(0, Number(req.query.lookbackHours) || 0));
    const recentCutoff = admin.firestore.Timestamp.fromDate(
      new Date(Date.now() - (lookbackHours ? lookbackHours * 3600 * 1000 : RECENT_WINDOW_MINUTES * 60 * 1000))
    );

    await runRef.set(
      {
        ok: true,
        userId,
        source: "runSyncNow",
        ...(onlyFeedIds.length ? { onlyFeedIds, lookbackHours } : {}),
        expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + SYNC_RUN_TTL_DAYS * 86400000),
        runType: "manual",
        status: "RUNNING",
        startedAt,
        ranAt: startedAt,
        recentCutoffIso: recentCutoff.toDate().toISOString(),

      },
      { merge: true }
    );

    try {
      // Reads and writes the jobs; their scores follow within seconds (exports.scoreQueuedJobs).
      const summary = await syncUserRecentJobs({ userId, now, recentCutoff, onlyFeedIds: onlyFeedIds.length ? onlyFeedIds : null });

      const finishedAt = admin.firestore.Timestamp.now();
      const durationMs = finishedAt.toMillis() - startedAt.toMillis();

      const response = {
        ok: true,
        userId,
        dryRun: false,
        scanned: summary.feedsProcessed,
        updated: summary.jobsWritten,


        // ✅ NEW
        feedsCount: summary.feedsCount,

        ranAt: startedAt,
        recentCutoffIso: recentCutoff.toDate().toISOString(),
        finishedAt,
        durationMs,
        ...summary,
      };

      await runRef.set(
        {
          status: "DONE",
          finishedAt,
          durationMs,

          ok: true,
          scanned: summary.feedsProcessed,
          updated: summary.jobsWritten,
          jobsWritten: summary.jobsWritten,

          // ✅ NEW
          feedsCount: summary.feedsCount,

          feedsProcessed: summary.feedsProcessed,
          failedFeeds: summary.failedFeeds,
          notModified: summary.notModified ?? null,
          ashby: summary.ashby ?? null,
          workday: summary.workday ?? null,
          fetchMs: summary.fetchMs ?? null,
          jobsFetched: summary.jobsFetched,
          jobsKeptRecent: summary.jobsKeptRecent,
          dropped: summary.dropped || null,
        },
        { merge: true }
      );

      // Send Push Notification
      await sendPushNotification(userId, summary, durationMs);

      return res.json(response);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      logger.error("runSyncNow failed:", e);

      const finishedAt = admin.firestore.Timestamp.now();
      const durationMs = finishedAt.toMillis() - startedAt.toMillis();

      await runRef.set(
        {
          ok: false,
          status: "FAILED",
          error: msg,
          finishedAt,
          durationMs,

          // ✅ NEW
          feedsCount: 0,
        },
        { merge: true }
      );

      return res.status(500).json({ error: msg });
    }
  }
}


/**
 * Admin-only: score chosen jobs (or the stale backlog) with the job-fit
 * assessment and return old vs new side by side. `dryRun` computes without
 * writing — used to evaluate the scorer on real jobs before trusting it.
 *
 * POST { jobIds?: string[], limit?: number, dryRun?: boolean, userId?: string }
 *   jobIds  → exactly those jobs
 *   else    → the newest stale jobs on the Jobs page (see staleJobsFor), up to `limit`
 *   userId  → whose scores (default: admin); lets the admin backfill a new user
 */
exports.rescoreJobs = onRequest(
  // invoker "public" only opens the URL; verifyToken below still restricts it to the admin.
  { region: REGION, timeoutSeconds: 540, memory: "1GiB", maxInstances: 1, cors: CORS_ORIGINS, invoker: "public", secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (req, res) => {
    let decoded;
    try {
      decoded = await verifyToken(req);
    } catch (err) {
      return res.status(err.statusCode || 401).json({ error: err.message });
    }
    if (decoded.uid !== ADMIN_UID) return res.status(403).json({ error: "Forbidden: Admin only." });

    const body = typeof req.body === "object" && req.body ? req.body : {};
    const dryRun = body.dryRun === true;
    const limit = Math.max(1, Math.min(400, Number(body.limit) || 50));
    const deadlineMs = Date.now() + 500 * 1000;
    const jobsCol = db.collection("users").doc(ADMIN_UID).collection("jobs");
    // Whose scores: the admin by default, or any user (for their first backfill).
    const targetUid = typeof body.userId === "string" && body.userId ? body.userId : ADMIN_UID;

    const profileSnap = await db.collection("users").doc(targetUid).collection("resume").doc("profile").get();
    if (!profileSnap.exists && body.typesEval !== true) return res.status(400).json({ error: `No resume profile for ${targetUid}.` });
    const profile = profileSnap.exists ? profileSnap.data() : {};

    const prefs = (await db.collection("users").doc(targetUid).collection("settings").doc("preferences").get()).data() || {};
    const targets = jobTypesFor(profile, prefs);

    // typesEval: free report of what the job-type filter does to this user's
    // Jobs page list, plus the running audit of skipped jobs.
    if (body.typesEval === true) {
      const allSnap = await db.collection("users").doc(ADMIN_UID).collection("aggregations").doc("allJobs").get();
      const list = allSnap.data()?.jobs || [];
      const docs = list.length ? await db.getAll(...list.map((j) => jobsCol.doc(j.id)), { fieldMask: ["title", "fullDescription"] }) : [];
      const gates = docs.filter((d) => d.exists).map((d) => ({ title: d.get("title") || "", ...shouldAssess(d.get("title"), targets, d.get("fullDescription") || "") }));
      const skipped = gates.filter((g) => !g.assess);
      const byType = {};
      for (const g of skipped) for (const f of (g.families.length ? g.families.slice(0, 1) : ["(description)"])) byType[f] = (byType[f] || 0) + 1;
      const scoring = (await db.collection("users").doc(targetUid).collection("settings").doc("scoring").get()).data() || {};
      return res.json({
        ok: true, userId: targetUid, targets, jobs: gates.length, assessed: gates.length - skipped.length, skipped: skipped.length, skippedByType: byType,
        assessedSample: gates.filter((g) => g.assess).slice(0, 20).map((g) => g.title),
        skippedSample: skipped.slice(0, 20).map((g) => `${g.title} [${g.families.join(",") || "description"}]`),
        audit: { sampled: scoring.auditSampled || 0, missed: scoring.auditMissed || 0, misses: scoring.auditMisses || [] },
      });
    }

    // screenOnly: only the free screens run (no model), see scoreNewJobsForUser.
    const screenOnly = body.screenOnly === true;
    // ruleOnly: full rule scoring while the AI stays paused (rule scores, flagged for the AI later); no model calls.
    const ruleOnly = body.ruleOnly === true;
    // Manual rescoring respects the global pause unless the caller overrides it.
    if (!screenOnly && !ruleOnly && body.ignorePause !== true && await aiScoringPaused()) {
      return res.status(409).json({ error: "AI job scoring is paused (users/{admin}/settings/aiControl.pauseJobScoring). Run scripts/ai-scoring-pause.mjs off, or pass ignorePause: true." });
    }

    let ids = Array.isArray(body.jobIds) ? body.jobIds.map(String).slice(0, 400) : null;
    const targetUser = (await db.collection("users").doc(targetUid).get()).data() || {};
    const tkTarget = targetsKey(targets) + (needsSponsorship(targetUser) ? "|visa" : "");
    if (!ids) ids = (await staleJobsFor(targetUid, profileStampOf(profile), { tk: tkTarget })).slice(0, limit).map((j) => j.id);
    const snaps = ids.length ? await db.getAll(...ids.map((id) => jobsCol.doc(id))) : [];
    const jobs = snaps.filter((s) => s.exists).map((s) => ({ jobDocId: s.id, ...s.data() }));

    if (!dryRun || screenOnly) {
      if (!jobs.length) return res.json({ ok: true, dryRun, screenOnly, userId: targetUid, requested: 0, scored: 0, results: [] });
      const scoresCol = db.collection("users").doc(targetUid).collection("jobScores");
      const readScores = async () => new Map((await db.getAll(...jobs.map((j) => scoresCol.doc(j.jobDocId)))).map((s) => [s.id, s.exists ? s.data() : {}]));
      const before = await readScores();
      const collect = [];
      const scored = await scoreNewJobsForUser(targetUid, jobs.map((j) => ({
        jobDocId: j.jobDocId, source: j.source, externalId: j.externalId, jobUrl: j.jobUrl, feedUrl: "",
      })), { deadlineMs, force: true, ignorePause: body.ignorePause === true, screenOnly, dryRun, collect });
      // A dry run reports what would have been written; a screen-only run leaves untouched jobs at their old score.
      const after = dryRun ? new Map(collect.map((r) => [r.jobId, { score: r.score, reason: r.reason, fit: r.fit }])) : await readScores();
      return res.json({
        ok: true, dryRun, screenOnly, userId: targetUid, requested: ids.length, scored,
        results: jobs.map((j) => {
          const a = after.get(j.jobDocId);
          const old = before.get(j.jobDocId)?.score ?? null;
          return {
            id: j.jobDocId, title: j.title, company: j.companyName, old,
            new: a ? (a.score ?? null) : (screenOnly ? old : null),
            reason: a?.reason || (screenOnly && !a ? before.get(j.jobDocId)?.reason || "" : ""),
            scoreVersion: a?.fit?.version ?? null,
            screened: Boolean(a?.fit?.screened),
          };
        }),
      });
    }

    const scorer = requireScorer();
    const profileText = buildProfileText(profile);
    const limiter = pLimit(SCORING_CONCURRENCY);
    const results = await Promise.all(jobs.map((j) => limiter(async () => {
      if (Date.now() > deadlineMs) return { id: j.jobDocId, title: j.title, company: j.companyName, old: j.relevanceScore ?? null, new: null, reason: "skipped (time)" };
      try {
        const fit = j.fullDescription
          ? await assessJobFit({ client: scorer.client, model: scorer.model, profileText, candidateYears: candidateYearsOf(profile), softwareCandidate: isSoftwareCandidate(profile), candidateTitles: recentTitlesOf(profile), jobTitle: j.title, jobDescription: j.fullDescription, jobJd: jdExtract.aiJobText(j) })
          : null;
        return {
          id: j.jobDocId, title: j.title, company: j.companyName, old: j.relevanceScore ?? null,
          new: fit ? fit.score : null, coverage: fit?.coverage ?? null, roleFit: fit?.roleFit, seniorityFit: fit?.seniorityFit, minYears: fit?.minYears ?? null,
          reason: fit?.reason || (j.fullDescription ? "assessment failed" : "no description"),
          downgraded: fit?.downgraded ?? null,
          requirements: fit?.requirements?.map((q) => `${q.covered === "yes" ? "✓" : q.covered === "partial" ? "~" : "✗"} [${q.need}] ${q.requirement}${q.evidence ? ` — "${q.evidence}"` : ""}`),
        };
      } catch (err) {
        return { id: j.jobDocId, title: j.title, company: j.companyName, old: j.relevanceScore ?? null, new: null, reason: `error: ${err?.message}` };
      }
    })));
    return res.json({ ok: true, dryRun, requested: ids.length, results });
  }
);

/**
 * ----------------------------
 * USER SYNC CORE
 * ----------------------------
 */
async function syncUserRecentJobs({ userId, now, recentCutoff, onlyFeedIds = null, fetchBudgetMs = FETCH_BUDGET_MS }) {
  const deadlineMs = now.toMillis() + SYNC_TIME_BUDGET_MS;
  const nowMs = now.toMillis();
  const stateCol = db.collection("users").doc(userId).collection("syncState");
  // A targeted sync (e.g. a just-added feed) reads those feed docs directly,
  // so it doesn't depend on the feed-list cache having caught up.
  const feeds = onlyFeedIds
    ? (await db.getAll(...onlyFeedIds.map((id) => db.collection("users").doc(userId).collection("feeds").doc(id))))
      .filter((d) => d.exists && !d.data().archivedAt)
      .map((d) => ({ id: d.id, ...feedListEntry(d.data()) }))
    : await loadActiveFeeds(userId);
  const feedsCount = feeds.length;

  if (feedsCount === 0) {
    return {
      ok: true,
      feedsCount,
      feedsProcessed: 0,
      failedFeeds: 0,
      jobsFetched: 0,
      jobsKeptRecent: 0,
      jobsWritten: 0,
    };
  }

  // ETag + last-good-read per feed (lib/feedCache.cjs; one or more docs). A
  // targeted catch-up (onlyFeedIds) wants the whole list, so it sends no ETag.
  const prevCache = await loadCache(stateCol);
  // The boards auto-apply works from first, and in each group the ones read
  // longest ago, so a run that runs out of time never leaves the same boards unread.
  const FIRST = new Set(["greenhouse", "ashby", "ashbyhq", "lever", "rippling"]);
  // When a feed was last read or, failing, last tried (t).
  const lastTried = (id) => Math.max(Number(prevCache[id]?.ok) || 0, Number(prevCache[id]?.t) || 0);
  // The busiest boards of the budgeted hosts first (lib/syncPipeline.cjs orderFeeds).
  const ordered = pipeline.orderFeeds(feeds, lastTried, FIRST, (id) => (Number.isFinite(prevCache[id]?.w) ? boardSchedule.weightNow(prevCache[id], nowMs) : 0));
  // Workday: this run's slice, the tenants read longest ago first; a targeted sync reads all it was given.
  const wdRef = stateCol.doc("workday");
  const wdLast = pipeline.parseWorkdayState((await wdRef.get().catch(() => null))?.data?.()?.json);
  const wdAll = feeds.filter((f) => String(f.source || "").toLowerCase() === "workday");
  // The server reads the companies that answer it, every run, and tries a few it does not know yet; the ones
  // behind a bot check are Chrome's (lib/syncPipeline.cjs, "Workday from the server").
  const wdPlan = onlyFeedIds ? { read: wdAll.map((f) => f.id), probe: [] } : pipeline.workdayServerPick(wdAll.map((f) => f.id), wdLast, nowMs, { probes: WORKDAY_PROBES_PER_RUN });
  // A company neither Chrome nor the server has read for an hour (the Mac asleep) is read from the employer's own
  // careers site where there is one (lib/workdayFront.cjs).
  const wdFront = new Set(onlyFeedIds ? [] : workdayFront.dueFronts(wdAll.map((f) => ({ id: f.id, parsed: parseWorkdayFeedUrl(f.url) })), wdLast, nowMs));
  for (const id of [...wdPlan.read, ...wdPlan.probe]) wdFront.delete(id);
  const wdPick = new Set([...wdPlan.read, ...wdPlan.probe, ...wdFront]);
  const wdTargets = wdFront.size ? await workdayTargets(userId).catch(() => null) : null;
  const wdOutcome = {}; // feedId -> "read" | "challenged" | "failed" (the server's own try this run) | "front" | "frontFailed"
  const wdRead = {};
  let workdayWaiting = 0;
  // 2026-11-18: Workday refuses the sync's server-side client (429 on nearly
  // every call), so the person's Chrome reads it (exports.workdayReader) and new
  // postings wait in users/{uid}/workdayInbox. 2026-12-28: that refusal is a bot
  // check on most companies' sites, not all: the sync reads the rest itself
  // (wdPlan above) and takes Chrome's postings from the inbox whenever there are any.
  const readerAt = (await db.collection("system").doc("workdayReader").get().catch(() => null))?.data?.()?.lastRunAt?.toMillis?.() || 0;
  const wdLocal = !onlyFeedIds && readerAt > Date.now() - 30 * 60 * 1000;
  const wdInbox = new Map();
  let inboxDocs = [];
  if (!onlyFeedIds) {
    inboxDocs = (await db.collection("users").doc(userId).collection("workdayInbox").orderBy("at").limit(300).get().catch(() => ({ docs: [] }))).docs;
    for (const d of inboxDocs) {
      const x = d.data();
      wdInbox.set(x.feedId, [...(wdInbox.get(x.feedId) || []), ...(Array.isArray(x.jobs) ? x.jobs : [])]);
    }
  }
  fetchGate.deadline = Date.now() + Math.min(fetchBudgetMs, Math.max(30 * 1000, deadlineMs - Date.now() - 120 * 1000));
  let deferredFeeds = 0, notDue = 0;
  const limiter = pLimit(FEED_CONCURRENCY);
  const idSourceRunBudget = { remaining: ID_SOURCE_MAX_NEW_PER_RUN };
  // ID-tracked feeds' "seen" marks of this run: stored only after the job
  // writes are known (see commitSeen), so a failed write never loses a job.
  const deferSeen = [];
  const jobsCol = db.collection("users").doc(userId).collection("jobs");
  const cacheUpdates = {};
  let notModified = 0;
  const fetchStartMs = Date.now();
  const bw = db.bulkWriter();
  // Which feed each job write belongs to, and the feeds with a write that
  // failed for good: their "read up to here" marks (feed cache, Workday
  // inbox) are left alone, so the next run fetches those jobs again instead
  // of starting after them (review, 2026-12-05).
  const writeFeed = new Map();
  const failedWriteFeeds = new Set();
  bw.onWriteError((err) => {
    // Contention, deadline, unavailable: try again (BulkWriter backs off).
    const transient = [4, 8, 10, 13, 14].includes(Number(err?.code)) || /deadline|unavailable|contention|aborted|resource exhausted/i.test(String(err?.message || ""));
    if (transient && (err?.failedAttempts || 0) < 5) return true;
    const path = err?.documentRef?.path;
    const fid = path ? writeFeed.get(path) : null;
    if (fid) failedWriteFeeds.add(fid);
    logger.error(`BulkWriter error${fid ? ` (feed ${fid})` : ""}: ${err?.message || err}`);
    return false;
  });
  // Feeds whose task ran to the end (Workday inbox postings of only these are dropped).
  const finishedFeeds = new Set();

  let feedsProcessed = 0;
  let failedFeeds = 0;

  let jobsFetched = 0;
  let jobsKeptRecent = 0;
  const dropped = { abroadLocation: 0, abroadBoard: 0, abroadDescription: 0, notUs: 0, old: 0 };
  const droppedSamples = []; // location strings kept out this run, for the 3 AM audit
  let jobsWritten = 0;
  let jdStructured = 0;

  // New jobs go out in waves while the run reads on: written (flush), put on
  // the Jobs page lists, then handed to the scorer (scoreQueue/{id}, read by
  // exports.scoreQueuedJobs). Nothing is scored in this run.
  let jobsNew = 0; // job docs that did not exist before this run
  let pendingJobs = []; // written this run, not yet on the lists
  let pendingScore = []; // new job docs, not yet handed to the scorer
  let firstPendingAt = 0, waveBusy = false, waves = 0, scoreQueued = 0;
  let waveChain = Promise.resolve();
  const runWave = () => {
    waveChain = waveChain.then(async () => {
      const jobs = pendingJobs, toScore = pendingScore;
      pendingJobs = []; pendingScore = []; firstPendingAt = 0;
      if (!jobs.length) return;
      waveBusy = true; waves += 1;
      try {
        await bw.flush();
        try {
          const { mergeIntoJobLists } = require("./lib/recentJobs.cjs");
          await mergeIntoJobLists(userId, jobs, { ttlDays: TTL_DAYS });
        } catch (err) { logger.warn(`job list update failed for ${userId}: ${err?.message || err}`); }
        scoreQueued += await enqueueForScoring(userId, toScore);
      } finally { waveBusy = false; }
    }).catch((err) => logger.error(`sync ${userId}: wave failed: ${err?.message || err}`));
    return waveChain;
  };
  const waveTimer = setInterval(() => { if (firstPendingAt && !waveBusy && Date.now() - firstPendingAt >= WAVE_MS) runWave(); }, 250);

  // Each budgeted host (Greenhouse, and Ashby and Lever as insurance): this
  // run's share of its boards. A budget is boards per 2 minutes; the share is
  // the part of it for the time since the previous run started (lib/hostBudget.cjs).
  const HOST_NAMES = Object.keys(hostBudget.HOSTS);
  const hostStates = await Promise.all(HOST_NAMES.map((h) => hostBudget.stateRef(db, h).get().then((d) => d.data() || {}).catch(() => ({}))));
  const hosts = {};
  HOST_NAMES.forEach((host, i) => {
    const state = hostStates[i];
    const { budget, coolUntil, resting } = hostBudget.budgetNow(state, host, nowMs);
    const all = feeds.filter((f) => hostBudget.hostOf(f.source) === host);
    const elapsedMs = hostBudget.elapsedFor(state.runAt, nowMs, { cadenceMs: READ_CADENCE_MS });
    const allowed = hostBudget.shareFor(budget, elapsedMs);
    hosts[host] = { host, state, budget, coolUntil, resting, all, elapsedMs, allowed, share: Math.min(all.length, allowed), pick: new Set(), read: 0, refused: 0, waiting: 0, matched: 0, restUntil: 0, detail: 0, detailSaved: 0 };
  });
  const gh = hosts.greenhouse;
  const ghAll = gh.all;
  // Once: each board's starting rate, from the person's applications of the
  // last 45 days (a record of where matching postings came from).
  let ghSeeded = gh.state.seeded === true;
  if (!ghSeeded && !onlyFeedIds) {
    try {
      const apps = await db.collection("users").doc(userId).collection("applications").select("jobId", "startedAt").get();
      const rows = apps.docs.map((d) => ({ feedId: String(d.get("jobId") || "").startsWith("greenhouse|") ? String(d.get("jobId")).split("|")[1] : "", t: Date.parse(d.get("startedAt") || "") || 0 }));
      const byLower = new Map(ghAll.map((f) => [f.id.toLowerCase(), f.id])); // job ids carry the feed id in lower case
      const seeds = boardSchedule.seedsFromHistory(rows, now.toMillis());
      let n = 0;
      for (const [lid, w] of Object.entries(seeds)) {
        const id = byLower.get(lid);
        if (!id || Number.isFinite(prevCache[id]?.w)) continue;
        prevCache[id] = { ...(prevCache[id] || {}), w, wt: now.toMillis() };
        n += 1;
      }
      ghSeeded = true;
      logger.info(`Greenhouse schedule: starting rates for ${n} board(s) from ${rows.filter((r) => r.feedId).length} applications`);
    } catch (e) { logger.warn(`Greenhouse schedule: seeding failed: ${e?.message || e}`); }
  }
  for (const h of Object.values(hosts)) {
    // Not the boards that are gone (404 within the last hours, lib/hostBudget.cjs).
    const ids = h.all.map((f) => f.id).filter((id) => onlyFeedIds || !hostBudget.goneNow(prevCache[id], nowMs));
    h.gone = h.all.length - ids.length;
    // Ashby answers with a copy up to two minutes old (lib/staleReread.cjs):
    // its hot boards are read every run, and again a moment after an old copy.
    // The second reads come out of the same share, so Ashby is asked no more often.
    if (h.host === "ashby" && !onlyFeedIds && !h.resting && h.share < ids.length) {
      const p = staleReread.plan(ids, (id) => prevCache[id], h.share, nowMs, { runMs: h.elapsedMs });
      h.pick = new Set(p.pick);
      h.reread = { hot: p.hot, max: p.max, left: p.max, waited: 0, stale: 0, asked: 0, fresh: 0, changed: 0, failed: 0, old: 0,
        // The other boards: read again after an old copy too, up to otherMax a run (lib/staleReread.cjs OTHER_REREADS).
        otherMax: staleReread.OTHER_REREADS, otherLeft: staleReread.OTHER_REREADS, o_stale: 0, o_asked: 0, o_fresh: 0, o_changed: 0, o_failed: 0 };
      continue;
    }
    // The whole host when the share covers it (Ashby and Lever today); else
    // the boards whose turn has come and the likeliest (lib/boardSchedule.cjs),
    // told the real time between runs so its turn maths holds at any cadence.
    // Greenhouse: the busiest boards every run, the rest by time unread x sqrt(rate) (pickMixed, and why).
    h.pick = new Set(onlyFeedIds ? ids : h.resting ? [] : h.share >= ids.length ? ids
      : hostBudget.cfgFor(h.host).rule === "mixed" ? boardSchedule.pickMixed(ids, (id) => prevCache[id], h.share, nowMs)
        : boardSchedule.pickBoards(ids, (id) => prevCache[id], h.share, nowMs, { runMs: h.elapsedMs }));
    // How long the boards read this run had waited (ms): what "every board at least every N min" is said from.
    h.waits = [...h.pick].map((id) => Number(prevCache[id]?.ok) || 0).filter((t) => t > 0).map((t) => nowMs - t);
  }
  // The person's job types: a board's rate counts new postings of these (lib/boardSchedule.cjs).
  let schedTargets = null;
  try {
    const [pSnap, prefSnap] = await Promise.all([
      db.collection("users").doc(userId).collection("resume").doc("profile").get(),
      db.collection("users").doc(userId).collection("settings").doc("preferences").get(),
    ]);
    schedTargets = jobTypesFor(pSnap.exists ? pSnap.data() : {}, prefSnap.data() || {});
  } catch (_) { schedTargets = null; }
  const ghDelays = []; // minutes from first publication to this read, per new matching posting
  // A board's learned rate fields, carried into its next cache entry.
  const rateOf = (e) => (e && Number.isFinite(e.w) ? { w: e.w, wt: e.wt, ...(e.lm ? { lm: e.lm } : {}) } : {});
  // The hot boards wait on purpose (for a copy to turn old, then for its
  // refresh): their own lane, so a waiting board holds up no other read.
  const hotLimiter = pLimit(FEED_CONCURRENCY);
  const ashbyLane = pLimit(60);
  // Workday's own reads go four at a time (workdayLimiter): a lane of their own, so they queue behind each other only.
  const workdayLane = pLimit(12);
  // Greenhouse's reads go ten at a time (ghLimiter) and there are hundreds a run: in the shared lane they held most
  // of its 120 places while waiting their turn, and every other board waited behind them. Their own lane, in order
  // (busiest boards first).
  const greenhouseLane = pLimit(hostBudget.cfgFor("greenhouse").concurrency + 6);
  const laneOf = (feed) => {
    const s = String(feed.source || "").toLowerCase();
    // Ashby's other boards may wait 2.5 s for a second read: their own lane, so the wait holds up no other source.
    return hosts.ashby?.reread?.hot.has(feed.id) ? hotLimiter : s === "workday" ? workdayLane : s.includes("greenhouse") ? greenhouseLane
      : hosts.ashby?.reread && hostBudget.hostOf(s) === "ashby" ? ashbyLane : limiter;
  };
  // One read of one feed. late: { jobs, done } for Workday postings that reached the inbox while this run was
  // under way (lateInbox below): the same steps for those postings alone, with no request to the company.
  const readFeedNow = async (feed, late = null) => {
      const feedId = feed.id;
      const srcLower = String(feed.source || "").toLowerCase();
      const isGh = srcLower.includes("greenhouse");
      const hb = hosts[hostBudget.hostOf(srcLower)] || null; // this feed's budgeted host, if any
      if (hb && (!hb.pick.has(feedId) || Date.now() < hb.restUntil)) { hb.waiting += 1; return; }
      const feedRef = db.collection("users").doc(userId).collection("feeds").doc(feedId);

      if (!late && srcLower === "workday" && !wdInbox.has(feedId) && !wdPick.has(feedId)) { workdayWaiting += 1; return; }
      // The other sources keep their 2-minute rate (Workday postings come from the inbox: no request).
      if (!onlyFeedIds && !hb && srcLower !== "workday" && !pipeline.dueThisRun(lastTried(feedId), nowMs, SLOW_SOURCE_GAP_MS)) { notDue += 1; return; }
      if (Date.now() > fetchGate.deadline) { deferredFeeds += 1; return; }
      try {
        let url = String(feed.url || "").trim();
        if (!url) throw new Error("Feed missing url");

        const source = String(feed.source || "").toLowerCase();
        const companyName = String(feed.companyName || feed.company || "Unknown");

        // Greenhouse: the light list (no descriptions) every run; the full
        // posting is fetched only for the few jobs updated since the cutoff
        // (fetchJobsFromFeed). 2026-11-11: content=true on all ~1,700 boards
        // every run was most of the sync's CPU.
        if (source.includes("greenhouse")) url = url.replace(/([?&])content=true&?/, "$1").replace(/[?&]$/, "");

        if (!late) feedsProcessed += 1;

        const isIdSource = source === "workday" || source === "oracle" || BOARD_SOURCES.has(source);
        const prevEntry = prevCache[feedId] || null;
        // Every job updated since this feed was last read, not only the last 20 minutes.
        const recentCutoffMs = feedCutoffMs({
          recentCutoffMs: recentCutoff ? recentCutoff.toMillis() : null,
          lastOkMs: onlyFeedIds ? null : prevEntry?.ok,
          nowMs: now.toMillis(),
          maxAgeMs: TTL_DAYS * 86400000,
        });
        const cond = isIdSource ? null : { etag: onlyFeedIds ? null : prevEntry?.e || null, known: onlyFeedIds ? {} : prevEntry?.k || {} };
        const rr = hb?.reread;
        if (cond && rr?.hot.has(feedId)) {
          cond.hot = {
            // Time for a second read (and its answer) before this run's fetch time is up, and the host not resting.
            take: () => { if (rr.left <= 0 || hb.restUntil || Date.now() + staleReread.WAIT_MS + 5000 > fetchGate.deadline) return false; rr.left -= 1; return true; },
            mayWait: (ms) => !hb.restUntil && Date.now() + ms + staleReread.WAIT_MS + 8000 < fetchGate.deadline,
            note: (what) => { rr[what] = (rr[what] || 0) + 1; },
          };
        } else if (cond && rr) {
          // Any other board of the host: no wait for the copy to turn, one second read after an old copy.
          cond.cold = {
            take: () => { if (rr.otherLeft <= 0 || hb.restUntil || Date.now() + staleReread.WAIT_MS + 5000 > fetchGate.deadline) return false; rr.otherLeft -= 1; return true; },
            mayWait: () => false,
            note: (what) => { const k = `o_${what}`; if (k in rr) rr[k] += 1; },
          };
        }

        // ID-tracked sources return only jobs whose IDs we have never seen for
        // this feed (already US-filtered and detail-enriched), so the recency
        // cutoff below does not apply to them.
        const idSourceArgs = { userId, feedId, url, now, runBudget: idSourceRunBudget, deferSeen };
        const resting = () => Promise.reject(Object.assign(new Error(`${hb.host} resting`), { code: "JW_DEFER" }));
        // Workday: what Chrome left in the inbox, and the server's own read of a company that answers it.
        const workdayJobs = async () => {
          if (late) return late.jobs;
          const inbox = wdInbox.get(feedId) || [];
          if (!wdPick.has(feedId)) return inbox;
          try {
            const own = await fetchWorkdayNewJobs(wdFront.has(feedId) ? { ...idSourceArgs, front: true, targets: wdTargets } : idSourceArgs);
            wdOutcome[feedId] = wdFront.has(feedId) ? "front" : "read";
            return [...inbox, ...own];
          } catch (e) {
            if (wdFront.has(feedId)) { // a backup that failed is not an error of the feed
              wdOutcome[feedId] = "frontFailed";
              logger.warn(`Workday feedId=${feedId}: the employer's own site was not read: ${e?.message || e}`);
              return inbox;
            }
            if (e?.challenge) wdOutcome[feedId] = "challenged";
            else if (e?.code !== "JW_DEFER") wdOutcome[feedId] = "failed";
            if (!wdInbox.has(feedId)) throw e;
            return inbox; // Chrome's postings are written all the same
          }
        };
        const rawJobs = source === "workday"
          ? await workdayJobs()
          : source === "oracle"
            ? await fetchOracleNewJobs(idSourceArgs)
            : BOARD_SOURCES.has(source)
              ? await (hb && Date.now() < hb.restUntil ? resting() : fetchBoardNewJobs(source, idSourceArgs))
              : isGh
                ? await ghLimiter(() => (Date.now() < hb.restUntil ? resting() : fetchJobsFromFeed(url, source, recentCutoffMs, cond)))
                : await (hb && Date.now() < hb.restUntil ? resting() : fetchJobsFromFeed(url, source, recentCutoffMs, cond));
        if (hb) hb.read += 1;
        if (rr && cond?.stale) rr.old += 1; // the list used was still an old copy
        jobsFetched += rawJobs.length;
        if (cond?.notModified) notModified += 1;

        const normalized = rawJobs
          .map((j) => normalizeJobMinimal(j, { source, companyName, companyKey: feedId, now, url }))
          .filter(Boolean);

        // Jobs kept out, by reason (Sync History's "kept out" card; the nightly audit reads them too).
        const locationFiltered = normalized.filter((j) => {
          if (jobInUS(j)) return true;
          const k = DROP_KEY[j.place?.why] || "notUs";
          dropped[k] = (dropped[k] || 0) + 1;
          if (droppedSamples.length < 40 && j.locationName) droppedSamples.push({ l: String(j.locationName).slice(0, 200), w: k, ...(j.place?.abroad ? { e: String(j.place.abroad).slice(0, 160) } : {}) });
          return false;
        });

        const recentOnly = isIdSource
          ? locationFiltered
          : locationFiltered.filter(
            (j) => j.sourceUpdatedTs && j.sourceUpdatedTs.toMillis() >= recentCutoffMs
          );
        dropped.old += locationFiltered.length - recentOnly.length;

        jobsKeptRecent += recentOnly.length;

        // Enrich Eightfold/Netflix jobs with descriptions during sync.
        // Greenhouse & Ashby already have them from the feed. Eightfold bulk feeds
        // don't include descriptions, so we fetch them per-job now and save to DB,
        // completely eliminating the need to re-fetch during AI scoring.
        const descEnricher = pLimit(5);
        await Promise.all(
          recentOnly.map((job) =>
            descEnricher(async () => {
              if (job.fullDescription) return; // Already have it (Greenhouse/Ashby)
              if (job.source !== "eightfold") return; // Only needed for Eightfold/Netflix

              try {
                const desc = await fetchJobDescription(job.source, job.externalId, url, null);
                if (desc && desc.length > 50) {
                  job.fullDescription = desc;
                }
              } catch (e) {
                logger.warn(`Desc enrichment failed for ${job.jobDocId}: ${e.message}`);
              }
            })
          )
        );

        // The job field (lib/jdExtract.cjs, docs/jd-structure/RULES.md): the posting word for word, without the
        // company's repeated text. Pay and who-can-apply go to their own fields; the company text is stored once
        // per company. What a company repeats is counted in jdProfiles as its postings arrive.
        const withParts = recentOnly.filter((j) => j.descParts && j.descParts.length);
        if (withParts.length) {
          try {
            const profRef = db.doc(`users/${userId}/jdProfiles/${feedId}`);
            const textRef = db.doc(`users/${userId}/companyText/${feedId}`);
            const [profDoc, textDoc] = await db.getAll(profRef, textRef);
            const state = jdExtract.loadState(profDoc.exists ? profDoc.data() : null);
            let stored = {};
            try { stored = textDoc.exists ? JSON.parse(textDoc.get("blocks") || "{}") : {}; } catch { stored = {}; }
            let changed = false, added = false;
            for (const job of withParts) {
              const r = jdExtract.structure({ title: job.title, parts: job.descParts, apiPay: job.descApiPay }, state);
              if (r.changed) changed = true;
              if (r.fields) { Object.assign(job, r.fields); jdStructured += 1; }
              if (jdExtract.mergeBlocks(stored, r.blocks)) added = true;
            }
            if (changed) bw.set(profRef, { ...jdExtract.saveState(state), source, companyName: companyName || null, updatedAt: now });
            // One string, not a map: Firestore would index every block's text.
            if (added) bw.set(textRef, { source, companyName: companyName || null, blocks: JSON.stringify(stored), blockCount: Object.keys(stored).length, updatedAt: now });
          } catch (err) {
            logger.warn(`sync ${userId}: job field not built for feed ${feedId}: ${err?.message || err}`);
          }
        }

        // Stage times, set once (lib/syncPipeline.cjs firstSeenFor): one read per
        // job about to be written tells whether it is new and what it already holds.
        let storedDocs = null;
        if (recentOnly.length) {
          try { storedDocs = await db.getAll(...recentOnly.map((j) => jobsCol.doc(j.jobDocId)), { fieldMask: ["firstSeenAt", "fetchedAt", "firstSourceUpdatedTs", "sourceUpdatedTs"] }); }
          catch (err) { logger.warn(`sync ${userId}: could not read stored jobs of feed ${feedId}: ${err?.message || err}`); }
        }
        // Greenhouse says when a posting was first published; updated_at moves on every edit.
        const firstPub = isGh ? new Map(rawJobs.map((j) => [String(j?.id), toTimestampOrNull(j?.first_published)])) : null;
        const newIds = new Set();

        let urgent = false;
        recentOnly.forEach((job, i) => {
          const jobRef = jobsCol.doc(job.jobDocId);

          const baseTs = job.sourceUpdatedTs || now;
          const expireAt = addDaysTs(baseTs, TTL_DAYS);
          // Visa / citizenship / clearance statements in the description (lib/eligibility.cjs).
          if (job.fullDescription) job.el = eligibilityOf(`${job.title || ""}. ${job.fullDescription}`).flags;
          const sd = storedDocs ? storedDocs[i] : null;
          // Stored doc unreadable: the stage fields are left as they are and the scorer decides (it skips scored jobs).
          const stage = sd
            ? pipeline.firstSeenFor(sd.exists ? { exists: true, firstSeenAt: sd.get("firstSeenAt"), fetchedAt: sd.get("fetchedAt"), firstSourceUpdatedTs: sd.get("firstSourceUpdatedTs"), sourceUpdatedTs: sd.get("sourceUpdatedTs") } : null, now, { sourceUpdatedTs: job.sourceUpdatedTs || null, firstPublished: firstPub?.get(String(job.externalId)) || null })
            : null;
          const stageFields = stage ? { firstSeenAt: stage.firstSeenAt, firstSourceUpdatedTs: stage.firstSourceUpdatedTs } : {};
          const isNew = stage ? stage.isNew : true;
          if (isNew) newIds.add(job.jobDocId);
          // A new job of the owner's job types: written and handed to the scorer now, not at the next wave.
          if (isNew && schedTargets && !urgent) { try { urgent = shouldAssess(job.title, schedTargets).assess; } catch (_) { urgent = false; } }
          const written = { ...job, fetchedAt: now, expireAt, ...stageFields };
          pendingJobs.push(written);
          if (!firstPendingAt) firstPendingAt = Date.now();
          writeFeed.set(jobRef.path, feedId);

          bw.set(jobRef, written, { merge: true });

          jobsWritten += 1;

          // Only a job never stored before goes to the scorer: one already
          // stored was handed over when it was new (a rewrite while it is being
          // scored would score it twice), and exports.syncHousekeeping scores
          // any listed job left without a score.
          if (isNew) {
            jobsNew += 1;
            pendingScore.push({
              jobDocId: job.jobDocId,
              source: job.source,
              externalId: job.externalId,
              feedUrl: url || feed.url,
              jobUrl: job.jobUrl || null,
              runAt: nowMs,
              readAt: Date.now(),
            });
          }
        });
        if (urgent) runWave();

        // Read and queued: remember the list's ETag and when it was read.
        if (source === "workday" && !(wdFront.has(feedId) && !wdInbox.has(feedId))) wdRead[feedId] = now.toMillis();
        if (isIdSource && source !== "workday") {
          // When it was read (the reading order and the slow sources' rate go by
          // it), and for a budgeted host (Lever) the board's rate: new postings
          // of the person's job types.
          const n = hb ? recentOnly.filter((j) => newIds.has(j.jobDocId) && shouldAssess(j.title, schedTargets).assess).length : 0;
          if (hb) hb.matched += n;
          cacheUpdates[feedId] = { ok: now.toMillis(), ...(n > 0 ? boardSchedule.observe(prevEntry, n, now.toMillis()) : rateOf(prevEntry)) };
        }
        if (!isIdSource) {
          // Versions fetched in full lately, so the next runs don't ask again.
          const k = feedDiff.mergeKnown(prevEntry?.k, cond?.fetched, now.toMillis());
          // What this read found, for the board's rate: postings first published
          // since the last read that are kept (US) and of the person's job types.
          let sched = rateOf(prevEntry);
          if (isGh) {
            const since = (prevEntry?.ok || now.toMillis() - 86400000) - 15 * 60 * 1000;
            const fresh = new Set(rawJobs.filter((j) => (Date.parse(j?.first_published || "") || 0) >= since).map((j) => String(j.id)));
            // Once: on the read that first stored it. (Until 2026-12-29 a posting counted again on every read
            // whose list had changed in its first 15 minutes, so a large board that is edited all day carried a
            // rate in the thousands, and "Today: found within 2 minutes" counted its postings several times.)
            const hits = recentOnly.filter((j) => fresh.has(String(j.externalId)) && newIds.has(j.jobDocId) && shouldAssess(j.title, schedTargets).assess);
            const n = hits.length;
            const pub = new Map(rawJobs.map((j) => [String(j.id), Date.parse(j?.first_published || "") || 0]));
            for (const j of hits) { const t = pub.get(String(j.externalId)); if (t) ghDelays.push((now.toMillis() - t) / 60000); }
            sched = boardSchedule.observe(prevEntry, n, now.toMillis());
            hb.matched += n;
          } else if (hb) {
            // Ashby: job docs created by this read, of the person's job types.
            // Stored only when there are some (a rate decays by itself).
            const n = recentOnly.filter((j) => newIds.has(j.jobDocId) && shouldAssess(j.title, schedTargets).assess).length;
            if (n > 0) sched = boardSchedule.observe(prevEntry, n, now.toMillis());
            hb.matched += n;
          }
          // More postings changed than one run may fetch: keep the old mark,
          // so the next run reads the list again and takes the rest.
          cacheUpdates[feedId] = cond?.partial
            ? { ...(prevEntry?.e ? { e: prevEntry.e } : {}), ...(prevEntry?.ok ? { ok: prevEntry.ok } : {}), ...(k ? { k } : {}), ...sched }
            : { ...(cond?.etag ? { e: cond.etag } : {}), ok: now.toMillis(), ...(k ? { k } : {}), ...sched };
          if (hb) { hb.detail += cond?.detailCalls || 0; hb.detailSaved += cond?.detailSaved || 0; }
        }
        // (A late pass says so on its own mark: the feed's first pass may not have finished, and its postings
        // must not be taken for written because these were.)
        if (late) late.done = true; else finishedFeeds.add(feedId);

        // Feed docs are written only when their health changes (the feed-list
        // cache trigger picks that up), not on every run.
        if (feed.lastError) await feedRef.set({ lastError: null, lastRecoveredAt: now }, { merge: true });
      } catch (e) {
        if (e?.code === "JW_DEFER") { deferredFeeds += 1; return; }
        const msg = e instanceof Error ? e.message : String(e);
        // A budgeted host's rate limit is the caller's doing, not the board's:
        // rest the host, read this board on a later run, record no feed error.
        if (hb && hostBudget.is429(msg)) {
          hb.refused += 1;
          const coolMs = hostBudget.cfgFor(hb.host).coolMs;
          if (!hb.restUntil) { hb.restUntil = Date.now() + coolMs; logger.warn(`${hb.host} 429 after ${hb.read} board(s) this run; resting ${coolMs / 60000} min`); }
          deferredFeeds += 1;
          return;
        }
        failedFeeds += 1;
        // A board that is gone is asked again in some hours, not first in every run (lib/hostBudget.cjs).
        if (hb && !onlyFeedIds && hostBudget.is404(msg)) cacheUpdates[feedId] = { ...(prevCache[feedId] || {}), x: nowMs };
        // A failing feed of the slower sources is tried at their rate too, not every minute.
        if (!hb && !onlyFeedIds) cacheUpdates[feedId] = { ...(prevCache[feedId] || {}), t: nowMs };
        logger.error(`Feed failed userId=${userId} feedId=${feed.id}: ${msg}`);
        if (errorKey(msg) !== errorKey(feed.lastError)) {
          await feedRef.set({ lastError: msg, lastErrorAt: now }, { merge: true });
        }
      }
  };
  // One pass of a feed at a time (its first pass and a late one never overlap).
  const feedChain = new Map();
  const readFeed = (feed, late = null) => {
    const run = (feedChain.get(feed.id) || Promise.resolve()).then(() => readFeedNow(feed, late));
    feedChain.set(feed.id, run.catch(() => {}));
    return run;
  };
  const tasks = ordered.map((feed) => laneOf(feed)(() => readFeed(feed)));

  // ── Workday postings that arrive while the run is under way ──
  // Chrome puts what it finds in the inbox at any moment, and the inbox was read once, as the run began: a
  // posting found a second later waited for the next run, up to a minute and 30 s on average, before it was
  // written and scored. The inbox is now looked at again every LATE_INBOX_MS while the boards are read, and a
  // posting that has come in goes through the same steps at once, inside this run (so there is one writer of
  // the run's state, as before). One that is not done here stays in the inbox for the next run, as before.
  const lateDocs = []; // { doc, late: { jobs, done } }
  let lateStop = null;
  const lateOver = new Promise((r) => { lateStop = r; });
  const lateInbox = (async () => {
    if (onlyFeedIds) return;
    const seen = new Set(inboxDocs.map((d) => d.id));
    const feedOf = new Map(feeds.map((f) => [f.id, f]));
    for (;;) {
      const over = await Promise.race([lateOver.then(() => true), new Promise((r) => setTimeout(() => r(false), LATE_INBOX_MS))]);
      if (over || Date.now() > fetchGate.deadline) return;
      let docs = [];
      try { docs = (await db.collection("users").doc(userId).collection("workdayInbox").orderBy("at").limit(300).get()).docs; } catch (_) { continue; }
      for (const d of docs) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        const x = d.data() || {};
        const feed = feedOf.get(x.feedId);
        const jobs = Array.isArray(x.jobs) ? x.jobs : [];
        if (!feed || !jobs.length) continue; // the next run's own rules for it
        const late = { jobs, done: false };
        lateDocs.push({ doc: d, late });
        await workdayLane(() => readFeed(feed, late)).catch((err) => logger.warn(`sync ${userId}: late Workday postings of ${x.feedId} not taken: ${err?.message || err}`));
      }
    }
  })();

  try { await Promise.all(tasks); lateStop(); await lateInbox; } finally { lateStop(); clearInterval(waveTimer); }
  // Each host's next budget: smaller after a 429, larger after a clean run that used its whole share.
  if (!onlyFeedIds) {
    for (const h of Object.values(hosts)) {
      const next = hostBudget.budgetNext({ budget: h.budget, coolUntil: h.coolUntil, ceil: h.state?.ceil, ceilAt: h.state?.ceilAt, ceilN: h.state?.ceilN }, { refused: h.refused, share: h.pick.size + (h.reread?.max || 0) + (h.reread?.otherMax || 0), allowed: h.allowed, elapsedMs: h.elapsedMs, restUntil: h.restUntil, nowMs: now.toMillis() }, h.host);
      // The longest a board waits for its turn. Under the mixed rule no turn is fixed: it is what the boards
      // read this run had waited, at the 95th of 100 (a board whose reads were failing is not the measure).
      const waited = [...(h.waits || [])].sort((a, b) => a - b);
      const turnMin = hostBudget.cfgFor(h.host).rule === "mixed" && waited.length
        ? Math.max(1, Math.round(waited[Math.floor(0.95 * (waited.length - 1))] / 60000))
        : Math.round(boardSchedule.maxAgeFor(h.all.length, Math.max(1, h.share), { runMs: h.elapsedMs }) / 60000);
      // budget: boards per 2 minutes (budgetPerMs). last: this run alone, which
      // stood for last.everySec seconds (share = budget x everySec / 120).
      const last = { at: Date.now(), read: h.read, matched: h.matched, turnMin, detail: h.detail, detailSaved: h.detailSaved, refused: h.refused, waiting: h.waiting, share: h.pick.size, boards: h.all.length, everySec: Math.round(h.elapsedMs / 1000) };
      if (h.host === "greenhouse") {
        const dayKey = new Date(now.toMillis() - 8 * 3600 * 1000).toISOString().slice(0, 10); // Pacific day
        const fresh = boardSchedule.addFreshness(h.state.fresh, ghDelays, dayKey);
        const freshDays = { ...(h.state.freshDays || {}), ...(h.state.fresh && h.state.fresh.day !== dayKey ? { [h.state.fresh.day]: h.state.fresh } : {}) };
        for (const d of Object.keys(freshDays).sort().slice(0, -14)) delete freshDays[d];
        const ghDoc = { ...next, budgetPerMs: hostBudget.PERIOD_MS, runAt: nowMs, seeded: ghSeeded, fresh, freshDays, last };
        await hostBudget.stateRef(db, h.host).set(ghDoc).catch(() => {});
        // The same numbers where the Feeds page can read them (the person's own data).
        await stateCol.doc("greenhouse").set({ budget: ghDoc.budget, budgetPerMs: hostBudget.PERIOD_MS, coolUntil: ghDoc.coolUntil || 0, ceil: ghDoc.ceil || 0, last: ghDoc.last, fresh: ghDoc.fresh, updatedAt: now }).catch(() => {});
        logger.info(`Greenhouse: read ${h.read}/${h.all.length} boards (${h.gone || 0} gone, not asked; share ${h.pick.size} for ${last.everySec} s of a budget of ${h.budget} per 2 min), ${h.detail} detail call(s) (${h.detailSaved} saved), ${h.matched} new matching, ${h.refused} refused (429); next budget ${next.budget}`);
      }
      if (h.reread) {
        const r = h.reread;
        logger.info(`${h.host}: ${h.read} board(s) read (${h.gone || 0} gone, not asked), ${r.max} hot; old copies from ${r.stale} hot board(s), ${r.asked} read again (${r.fresh} then current, ${r.changed} with a newer list, ${r.failed} failed), ${r.waited} waited for the copy to turn; old copies from ${r.o_stale} other board(s), ${r.o_asked} read again (${r.o_fresh} then current, ${r.o_changed} with a newer list, ${r.o_failed} failed); ${r.old} list(s) used were still old copies`);
      }
      if (h.host !== "greenhouse" && (h.refused > 0 || Number(h.state.budget) > 0)) {
        // Ashby, Lever: nothing is stored (and every board read every run)
        // until a first 429; from then on the same budget as Greenhouse.
        await hostBudget.stateRef(db, h.host).set({ ...next, budgetPerMs: hostBudget.PERIOD_MS, runAt: nowMs, last }).catch(() => {});
        logger.info(`${h.host}: read ${h.read}/${h.all.length} boards (share ${h.pick.size}), ${h.refused} refused (429); next budget ${next.budget} per 2 min`);
      }
    }
  }
  fetchGate.deadline = Infinity;
  const fetchMs = Date.now() - fetchStartMs;
  // The last wave: the jobs not yet sent go on the lists and to the scorer
  // first, the bookkeeping below after.
  await runWave();
  await bw.close();
  // ID-tracked feeds: ids are marked seen now that their job writes are known.
  // A feed whose task did not finish, or with a write that failed for good,
  // keeps the ids of the jobs it returned unseen: the next run fetches them again.
  if (deferSeen.length) {
    const results = await Promise.allSettled(deferSeen.map((d) => commitSeen(d, { writeFailed: failedWriteFeeds.has(d.feedId) || !finishedFeeds.has(d.feedId) })));
    const bad = results.filter((r) => r.status === "rejected");
    if (bad.length) logger.warn(`sync ${userId}: ${bad.length} feed state write(s) failed: ${bad[0].reason?.message || bad[0].reason}`);
  }
  // A feed with a failed job write keeps its old cache mark: the next read starts before that job.
  for (const fid of failedWriteFeeds) delete cacheUpdates[fid];
  if (failedWriteFeeds.size) logger.warn(`sync ${userId}: job writes failed for ${failedWriteFeeds.size} feed(s); they are read again next run`);
  // Inbox postings are written now (bw.close above): drop those of the feeds
  // that ran to the end with every write saved. A feed left for the next run
  // (fetch deadline) keeps its postings: Chrome marked their ids seen, so
  // deleting them unwritten lost them for good (review, 2026-12-05). Postings
  // that could not be written for two days (a feed no longer followed, one
  // that keeps failing) go then, so they never block the inbox.
  const lateOf = new Map(lateDocs.map((l) => [l.doc.id, l.late]));
  const inboxDone = [...inboxDocs, ...lateDocs.map((l) => l.doc)].filter((d) => {
    const x = d.data() || {};
    // Taken while the run was under way: done when its own pass ran to the end.
    if (lateOf.has(d.id)) return lateOf.get(d.id).done && !failedWriteFeeds.has(x.feedId);
    if (finishedFeeds.has(x.feedId) && !failedWriteFeeds.has(x.feedId)) return true;
    const at = x.at?.toMillis ? x.at.toMillis() : (Date.parse(x.at || "") || Number(x.at) || 0);
    return at > 0 && Date.now() - at > 2 * 86400000;
  });
  if (inboxDone.length) {
    const del = db.batch();
    for (const d of inboxDone) del.delete(d.ref);
    await del.commit().catch((err) => logger.warn(`workday inbox cleanup failed for ${userId}: ${err?.message || err}`));
  }
  if (inboxDocs.length + lateDocs.length > inboxDone.length) logger.info(`sync ${userId}: ${inboxDocs.length + lateDocs.length - inboxDone.length} Workday inbox doc(s) kept for the next run`);
  if (lateDocs.length) logger.info(`sync ${userId}: ${lateDocs.length} Workday inbox doc(s) arrived during the run, ${lateDocs.filter((l) => l.late.done).length} taken at once`);
  if (deferredFeeds) logger.info(`sync ${userId}: ${deferredFeeds} board(s) left for the next run (fetch time or Workday rate limit)`);

  // Workday tenants read this run go to the back of the line; a 429'd one stays in front.
  const wdCount = (what) => Object.values(wdOutcome).filter((x) => x === what).length;
  if (Object.keys(wdRead).length || Object.keys(wdOutcome).length) {
    try {
      await db.runTransaction(async (tx) => {
        const st = pipeline.parseWorkdayState((await tx.get(wdRef)).data()?.json);
        // A full run keeps the followed companies only (an unfollowed one drops out). A targeted run knows
        // only the feeds it was given: it keeps every company's entry (it used to write back just its own, so
        // a targeted sync of one Workday feed would have left the state holding that one company; found
        // 2026-12-29, not known to have happened).
        const keep = onlyFeedIds ? { ...st } : {};
        for (const f of wdAll) {
          const o = wdOutcome[f.id];
          const e = o === "read" ? pipeline.workdayServerRead(st[f.id], nowMs)
            : o === "challenged" ? pipeline.workdayChallenged(st[f.id], nowMs)
              : o === "failed" ? pipeline.workdayServerFailed(st[f.id], nowMs)
                : o === "front" || o === "frontFailed" ? workdayFront.afterFront(wdRead[f.id] ? pipeline.workdayTouched(st[f.id], wdRead[f.id]) : st[f.id], o === "front", nowMs)
                : wdRead[f.id] ? pipeline.workdayTouched(st[f.id], wdRead[f.id]) : st[f.id];
          if (e) keep[f.id] = e;
        }
        tx.set(wdRef, { json: JSON.stringify(keep), read: Object.keys(wdRead).length, updatedAt: now }, { merge: true });
      });
    } catch (err) { logger.warn(`workday rotation save failed for ${userId}: ${err?.message || err}`); }
  }
  logger.info(`sync ${userId}: Workday: the server read ${wdCount("read")} of the ${wdPlan.read.length} companies that answer it and tried ${wdPlan.probe.length} more (${wdCount("challenged")} behind a bot check, ${wdCount("failed")} failed), and ${wdCount("front")} of ${wdFront.size} from the employer's own site; ${inboxDocs.length} inbox doc(s) from Chrome (${wdLocal ? "reading" : "not seen for 30 minutes"}) this run (${wdAll.length} tenants)${Date.now() < fetchGate.workdayCoolUntil ? ", paused after a 429" : ""}`);

  // Saved after the jobs are written: a crash before this re-reads those boards in full.
  try {
    const activeIds = onlyFeedIds ? [...new Set([...Object.keys(prevCache), ...feeds.map((f) => f.id)])] : feeds.map((f) => f.id);
    const merged = mergeCache(prevCache, cacheUpdates, activeIds);
    await saveCache(db, stateCol, merged, { updatedAt: now });
  } catch (err) {
    logger.warn(`feed cache save failed for ${userId}: ${err?.message || err}`);
  }
  if (notDue) logger.info(`sync ${userId}: ${notDue} feed(s) of the slower sources read under ${SLOW_SOURCE_GAP_MS / 1000} s ago wait for the next run`);
  logger.info(`sync ${userId}: ${jobsWritten} job(s) written (${jobsNew} new), ${scoreQueued} handed to the scorer in ${waves} wave(s); kept out: ${JSON.stringify(dropped)}`);
  await recordDrops(db, userId, dropped, droppedSamples).catch((err) => logger.warn(`drop counts not saved for ${userId}: ${err?.message || err}`));

  return {
    ok: true,
    feedsCount,
    feedsProcessed,
    failedFeeds,
    notModified,
    // Ashby's old copies (lib/staleReread.cjs): hot boards, how many answered with one, how many second reads
    // gave the current list, and how many lists used were still old (hot or not).
    ashby: hosts.ashby?.reread ? (({ max, waited, stale, asked, fresh, changed, failed, old, o_stale, o_asked, o_fresh, o_changed, o_failed }) => ({ read: hosts.ashby.read, hot: max, waited, stale, asked, fresh, changed, failed, old, others: { stale: o_stale, asked: o_asked, fresh: o_fresh, changed: o_changed, failed: o_failed } }))(hosts.ashby.reread) : null,
    fetchMs,
    jobsFetched,
    jobsKeptRecent,
    dropped,
    deferredFeeds,
    workdayRead: Object.keys(wdRead).length,
    // Workday by who read it: the server's own companies, its tries of others, Chrome's inbox.
    workday: { open: wdPlan.read.length, read: wdCount("read"), tried: wdPlan.probe.length, challenged: wdCount("challenged"), failed: wdCount("failed"), front: wdCount("front"), frontFailed: wdCount("frontFailed"), inbox: inboxDocs.length, late: lateDocs.length, chrome: wdLocal },
    workdayWaiting,
    jobsWritten,
    jdStructured,
    jobsNew,
    scoreQueued,
    waves,
    notDue,
  };
}

/**
 * One-off catch-up for one feed (scripts/harvest-week.mjs, harvest-all-open.mjs):
 * jobs posted in [since, until) that `wantJob(title, description)` accepts and
 * that aren't in the database yet, written with an expiry no earlier than
 * `retainUntil`. With `extendExisting`, matching jobs already stored get the
 * same expiry too (never shortened). Returns counts plus `rows` (one per
 * matching job, with `status` "missing" | "existing") for reports.
 * Not used by the scheduled sync; the normal 3-day TTL is untouched.
 */
async function harvestFeedJobs({ userId, feed, since, until, wantJob, retainUntil, weekTag, dryRun = false, extendExisting = false }) {
  const now = admin.firestore.Timestamp.now();
  const source = String(feed.source || "").toLowerCase();
  let url = String(feed.url || "").trim();
  if (source.includes("greenhouse") && !url.includes("content=true")) url += url.includes("?") ? "&content=true" : "?content=true";
  const companyName = String(feed.companyName || feed.company || "Unknown");
  const maxAgeDays = Math.ceil((now.toMillis() - since.getTime()) / 86400000);
  const harvest = { maxAgeDays, dryRun, wantRow: (row) => wantJob(row.raw?.title || row.raw?.Title || row.raw?.text || row.raw?.name || row.raw?.jobOpeningName || "", "") };
  const idArgs = { userId, feedId: feed.id, url, now, runBudget: { remaining: Infinity }, harvest };
  const raw = source === "workday" ? await fetchWorkdayNewJobs(idArgs)
    : source === "oracle" ? await fetchOracleNewJobs(idArgs)
      : BOARD_SOURCES.has(source) ? await fetchBoardNewJobs(source, idArgs)
        : await fetchJobsFromFeed(url, source, since.getTime());

  const jobs = raw
    .map((j) => normalizeJobMinimal(j, { source, companyName, companyKey: feed.id, now, url }))
    .filter(Boolean)
    .filter(jobInUS)
    .filter((j) => {
      const t = j.sourceUpdatedTs?.toMillis?.();
      return t != null && t >= since.getTime() && t < until.getTime();
    })
    .filter((j) => wantJob(j.title, j.fullDescription || ""));
  if (!jobs.length) return { fetched: raw.length, matched: 0, written: 0, extended: 0, rows: [] };

  const col = db.collection("users").doc(userId).collection("jobs");
  const existing = [];
  for (let i = 0; i < jobs.length; i += 300) existing.push(...(await db.getAll(...jobs.slice(i, i + 300).map((j) => col.doc(j.jobDocId)), { fieldMask: ["expireAt", "retainUntil"] })));
  const retainTs = admin.firestore.Timestamp.fromDate(retainUntil);
  const missing = jobs.filter((_, i) => !existing[i].exists);
  // Stored jobs whose expiry falls before retainUntil (only with extendExisting).
  const toExtend = extendExisting ? jobs.filter((_, i) => existing[i].exists && (existing[i].get("expireAt")?.toMillis?.() || 0) < retainTs.toMillis()) : [];
  const rows = jobs.map((j, i) => ({
    id: j.jobDocId, title: j.title, companyName: j.companyName, locationName: j.locationName || "", jobUrl: j.jobUrl || "", applyUrl: j.applyUrl || "",
    source: j.source, postedAt: j.sourceUpdatedTs?.toDate?.()?.toISOString?.() || "", description: j.fullDescription || "",
    status: existing[i].exists ? "existing" : "missing",
  }));
  if (dryRun) return { fetched: raw.length, matched: jobs.length, written: 0, missing: missing.length, extended: toExtend.length, rows };
  const bw = db.bulkWriter();
  for (const job of missing) {
    if (job.fullDescription) job.el = eligibilityOf(`${job.title || ""}. ${job.fullDescription}`).flags;
    const normal = addDaysTs(job.sourceUpdatedTs || now, TTL_DAYS);
    bw.set(col.doc(job.jobDocId), {
      ...job,
      fetchedAt: now,
      expireAt: normal.toMillis() > retainTs.toMillis() ? normal : retainTs,
      retainUntil: retainTs,
      retainedForWeek: weekTag,
      harvestedAt: now,
    }, { merge: true });
  }
  for (const job of toExtend) {
    bw.set(col.doc(job.jobDocId), { expireAt: retainTs, retainUntil: retainTs, retainedForWeek: weekTag }, { merge: true });
  }
  await bw.close();
  return { fetched: raw.length, matched: jobs.length, written: missing.length, extended: toExtend.length, rows };
}

/**
 * ----------------------------
 * FEED LIST CACHE
 * ----------------------------
 * The sync needs every active feed each run. Reading ~1,300 feed docs every
 * 15 minutes was ~125k reads a day, so the list lives in one doc,
 * users/{admin}/aggregations/feedList, kept current by onFeedWritten below
 * and rebuilt nightly (and whenever it's missing or a day old).
 */
const FEED_LIST_MAX_AGE_MS = 26 * 3600 * 1000;

function feedListEntry(d) {
  return {
    url: d.url || "",
    source: d.source || "",
    companyName: d.companyName || d.company || "",
    // The error's key only (no response body, capped): the full text of ~800
    // failing feeds would push this one doc past 1 MiB (review, 2026-12-05).
    lastError: d.lastError ? errorKey(d.lastError) : null,
  };
}

async function rebuildFeedList(userId) {
  const col = db.collection("users").doc(userId).collection("feeds");
  const [snap, archivedSnap] = await Promise.all([col.where("archivedAt", "==", null).get(), col.where("archivedAt", "!=", null).select().get()]);
  const feeds = {};
  snap.forEach((d) => { feeds[d.id] = feedListEntry(d.data()); });
  await db.collection("users").doc(userId).collection("aggregations").doc("feedList").set({
    feeds,
    // Archived feed ids: auto-apply skips their jobs without reading every feed doc.
    archived: archivedSnap.docs.map((d) => d.id),
    builtAt: admin.firestore.Timestamp.now(),
  });
  return feeds;
}

async function loadActiveFeeds(userId) {
  const snap = await db.collection("users").doc(userId).collection("aggregations").doc("feedList").get();
  const data = snap.exists ? snap.data() : null;
  const fresh = data?.feeds && data.builtAt?.toMillis?.() > Date.now() - FEED_LIST_MAX_AGE_MS;
  const feeds = fresh ? data.feeds : await rebuildFeedList(userId);
  return Object.entries(feeds).map(([id, f]) => ({ id, ...f }));
}

/** Errors that differ only in a request id (Workday's errorCaseId) count as the same. */
function errorKey(msg) {
  return msg ? String(msg).split(". Body:")[0].trim().slice(0, 160) : "";
}

/**
 * Nightly: archive boards that have answered 404/410 for DEAD_FEED_DAYS in a
 * row (lastErrorAt is when the current error first appeared; a recovery
 * clears it). Archived feeds can be restored from the Feeds page.
 */
const DEAD_FEED_DAYS = 14;
async function archiveDeadFeeds(userId) {
  const cutoff = Date.now() - DEAD_FEED_DAYS * 86400000;
  const snap = await db.collection("users").doc(userId).collection("feeds").where("archivedAt", "==", null).get();
  const dead = snap.docs.filter((d) => {
    const x = d.data();
    return /^HTTP (404|410)\b/.test(x.lastError || "") && x.lastErrorAt?.toMillis?.() < cutoff;
  });
  if (!dead.length) return 0;
  const now = admin.firestore.Timestamp.now();
  const bw = db.bulkWriter();
  for (const d of dead) bw.set(d.ref, { archivedAt: now, archivedReason: `Board returned ${d.data().lastError.slice(0, 8)} for ${DEAD_FEED_DAYS}+ days` }, { merge: true });
  await bw.close();
  logger.info(`archiveDeadFeeds: archived ${dead.length} feeds: ${dead.map((d) => d.data().companyName || d.data().company).join(", ")}`);
  return dead.length;
}

// Every application's summary row follows its record (lib/appIndex.cjs): the pages the Applications and Jobs pages
// and the auto-apply queue read instead of every full record.
exports.onApplicationWritten = onDocumentWritten(
  { document: "users/{uid}/applications/{appId}", region: REGION, memory: "256MiB", maxInstances: 5 },
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    // Nothing a row holds changed (an answer log saved again, a trace added): no write.
    if (before && after && appIndex.dayOf(before) === appIndex.dayOf(after) && JSON.stringify(appIndex.rowOf(before)) === JSON.stringify(appIndex.rowOf(after))) return;
    try { await appIndex.sync(db, event.params.uid, event.params.appId, { wasDay: before ? appIndex.dayOf(before) : null }); }
    catch (err) { logger.error(`onApplicationWritten ${event.params.uid}/${event.params.appId}: ${err?.message || err}; the nightly audit repairs it`); }
  }
);

exports.onFeedWritten = onDocumentWritten(
  { document: "users/{uid}/feeds/{feedId}", region: REGION },
  async (event) => {
    if (event.params.uid !== ADMIN_UID) return;
    const listRef = db.collection("users").doc(ADMIN_UID).collection("aggregations").doc("feedList");
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const active = after && !after.archivedAt;
    // Skip writes that don't change anything the sync reads.
    if (before && after && !before.archivedAt === !after.archivedAt &&
        JSON.stringify(feedListEntry(before)) === JSON.stringify(feedListEntry(after))) return;
    const path = new admin.firestore.FieldPath("feeds", event.params.feedId);
    const id = event.params.feedId;
    const FV = admin.firestore.FieldValue;
    const update = () => listRef.update(path, active ? feedListEntry(after) : FV.delete(),
      "archived", after && after.archivedAt ? FV.arrayUnion(id) : FV.arrayRemove(id));
    // Many feeds change at once after a run: contention is retried; only a
    // missing list is rebuilt (a rebuild reads every feed doc).
    for (let attempt = 1; ; attempt++) {
      try { await update(); return; } catch (err) {
        if (err?.code === 5 || /NOT_FOUND|No document to update/i.test(err?.message || "")) {
          logger.warn("feedList missing; rebuilding");
          await rebuildFeedList(ADMIN_UID);
          return;
        }
        if (attempt >= 5) { logger.warn(`feedList update failed (${err?.message}); the nightly rebuild will catch up`); return; }
        await new Promise((r) => setTimeout(r, 300 * attempt + Math.random() * 500));
      }
    }
  }
);

/**
 * ----------------------------
 * LIST USERS TO PROCESS
 * ----------------------------
 */
async function listUserIdsToProcess() {
  return [ADMIN_UID];
}

/**
 * Returns the set of users who should have AI scoring run for them on the
 * next sync. Admin is always included (AI is always on for admin). Other
 * users must have `aiAccess === true` on their user doc — admin grants this
 * from the Users page. New signups default to `aiAccess: false`.
 */
async function listAiEnabledUserIds() {
  // Only the accounts with the flag, and only their ids: this ran every two minutes on every account's whole
  // document (profile, saved answers, sessions).
  const snap = await db.collection("users").where("aiAccess", "==", true).select("accountStatus", "trialEndsAt").get();
  const uids = new Set([ADMIN_UID]);
  // An account that was deactivated, or whose trial has ended, cannot sign in: nothing is scored for it. (It was
  // scored, at the AI's price, for as long as the flag stayed on.)
  snap.forEach((d) => { if (accountLive(d.data())) uids.add(d.id); });
  return Array.from(uids);
}

/**
 * Global pause for the automatic AI job assessment:
 * users/{admin}/settings/aiControl { pauseJobScoring: true }.
 * While set, the sync and the backlog still give new jobs the free rule score
 * (flagged aiPending, so the AI picks them up once the pause is lifted) and
 * never call the AI for them. Cover letters, tailored resumes, the assistant
 * and auto-apply are not affected. Toggle with scripts/ai-scoring-pause.mjs.
 * Cached for a minute per instance (the sync calls this several times a run).
 */
let _aiControl = { at: 0, paused: false };
async function aiScoringPaused() {
  if (Date.now() - _aiControl.at < 60_000) return _aiControl.paused;
  try {
    const snap = await db.collection("users").doc(ADMIN_UID).collection("settings").doc("aiControl").get();
    _aiControl = { at: Date.now(), paused: snap.exists && snap.data()?.pauseJobScoring === true };
  } catch (err) {
    logger.warn(`aiScoringPaused: could not read aiControl, keeping last value: ${err?.message}`);
    _aiControl.at = Date.now();
  }
  return _aiControl.paused;
}

/**
 * ----------------------------
 * FETCHING
 * ----------------------------
 */
// `cond` (optional, Greenhouse/Ashby/plain lists): { etag } in; on return
// cond.notModified is true when the board answered 304 (nothing changed, []
// returned) and cond.etag holds the ETag of the list just read.
async function fetchJobsFromFeed(url, source, recentCutoffMs, cond = null) {
  if (
    source.includes("eightfold") ||
    source.includes("microsoft") ||
    source.includes("paypal") ||
    source.includes("netflix")
  ) {
    return await fetchEightfoldJobsPaginated(url, recentCutoffMs);
  }

  // A hot board (cond.hot, lib/staleReread.cjs): read again a moment after an old copy.
  // (cond.cold: any other board of a host that answers with old copies, read again without the wait before.)
  const again = cond?.hot || cond?.cold;
  const got = again
    ? await staleReread.read(url, (etag, second) => fetchJsonCond(url, etag, second ? 0 : 2), cond.etag || null, { ...again, refusal: (e) => hostBudget.is429(e?.message) })
    : await fetchJsonCond(url, cond?.etag || null);
  if (cond) { cond.notModified = got.notModified; cond.etag = got.etag; cond.stale = !!got.stale; }
  if (got.notModified) return [];
  const json = got.json;

  if (source.includes("greenhouse")) {
    const jobs = Array.isArray(json?.jobs) ? json.jobs : [];
    if (url.includes("content=true") || recentCutoffMs == null) return jobs;
    // Only jobs updated since the cutoff are kept by the sync: fetch just
    // those in full (description, departments, offices).
    const base = url.split("?")[0].replace(/\/jobs\/?$/, "");
    const recent = jobs.filter((j) => (Date.parse(j.updated_at || "") || 0) >= recentCutoffMs);
    // One detail request per job is the costly part when a board re-stamps
    // hundreds of postings at once (lib/feedDiff.cjs, 2026-12-05): none for a
    // posting plainly outside the US, none for a version already fetched, and
    // at most GH_DETAIL_MAX a run (the rest on the next runs).
    const plan = feedDiff.planDetails(recent, { known: cond?.known || {}, foreign: (j) => NON_US_LOCATION_RE.test(String(j?.location?.name || "")) && !jobMatchesLocationFilter({ title: j.title, locationTokens: extractLocationTokens(String(j?.location?.name || "")) }), max: GH_DETAIL_MAX });
    if (cond) { cond.partial = plan.deferred > 0; cond.fetched = {}; cond.detailCalls = plan.fetch.length; cond.detailSaved = plan.skippedKnown + plan.skippedForeign; }
    const full = await Promise.all(plan.fetch.map((j) => ghDetailLimiter(async () => {
      try {
        const d = { ...j, ...(await fetchJson(`${base}/jobs/${j.id}`)) };
        if (cond) cond.fetched[String(j.id)] = Date.parse(j.updated_at || "") || 0;
        return d;
      } catch (e) {
        if (hostBudget.is429(e?.message)) throw e; // the host is refusing: stop, read this board later
        return j;
      }
    })));
    return full;
  }

  if (source.includes("ashby")) {
    if (Array.isArray(json)) return json;
    if (Array.isArray(json?.jobs)) return json.jobs;
    if (Array.isArray(json?.results)) return json.results;
    if (Array.isArray(json?.data?.jobs)) return json.data.jobs;
    if (Array.isArray(json?.postings)) return json.postings;
    return [];
  }

  if (Array.isArray(json?.jobs)) return json.jobs;
  if (Array.isArray(json)) return json;
  return [];
}

/**
 * Paginated fetcher for Eightfold-based APIs (including Microsoft, PayPal, etc.).
 * Uses offset-based pagination (start=0, 10, 20, ...).
 * Stops early when jobs are older than recentCutoff to avoid unnecessary requests.
 */
async function fetchEightfoldJobsPaginated(baseUrl, recentCutoffMs) {
  const PAGE_SIZE = 10;
  const MAX_JOBS = 5000;
  const allPositions = [];

  // Parse URL and ensure start param can be manipulated
  const urlObj = new URL(baseUrl);
  let offset = parseInt(urlObj.searchParams.get("start") || "0", 10);

  while (allPositions.length < MAX_JOBS) {
    urlObj.searchParams.set("start", String(offset));
    const json = await fetchJson(urlObj.toString());

    const positions = json?.positions || json?.data?.positions;
    if (!Array.isArray(positions) || positions.length === 0) break;

    allPositions.push(...positions);

    // Smart stop: if the oldest job on this page is older than our cutoff, stop
    if (recentCutoffMs) {
      const oldestOnPage = positions[positions.length - 1];
      const oldestEpoch = oldestOnPage?.t_update || oldestOnPage?.postedTs || 0;
      const oldestTs = oldestEpoch * 1000; // epoch seconds → ms
      if (oldestTs > 0 && oldestTs < recentCutoffMs) {
        logger.info(`Eightfold pagination: stopping at offset=${offset}, oldest job on page is past cutoff`);
        break;
      }
    }

    // If we got fewer than PAGE_SIZE, we've reached the end
    if (positions.length < PAGE_SIZE) break;

    const totalCount = json?.count ?? json?.data?.count ?? Infinity;
    offset += PAGE_SIZE;
    if (offset >= totalCount) break;
  }

  logger.info(`Eightfold pagination: fetched ${allPositions.length} total positions`);
  return allPositions;
}

async function fetchJson(url, maxRetries = 2) {
  return (await fetchJsonCond(url, null, maxRetries)).json;
}

/**
 * GET JSON, sending `etag` back as If-None-Match. Returns { notModified: true }
 * on a 304, else { json, etag } with the board's new ETag (null if none).
 */
async function fetchJsonCond(url, etag, maxRetries = 2) {
  let attempts = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    gateCheck();
    const resp = await fetch(url, {
        // One hung board must not hold up the whole run (default is ~5 minutes).
        signal: AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS),
      method: "GET",
      headers: {
        accept: "application/json,text/plain,*/*",
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        ...(etag ? { "if-none-match": etag } : {}),
      },
    });

    if (resp.status === 304 && etag) {
      await resp.arrayBuffer().catch(() => {});
      return { notModified: true, json: null, etag, stale: staleReread.staleAnswer(resp.headers), age: staleReread.ageOf(resp.headers) };
    }
    if (!resp.ok) {
      // Greenhouse's 429 is its per-caller limit: retrying only spends more of it.
      // (Ashby and Lever the same: a 429 rests the host, lib/hostBudget.cjs.)
      if ((resp.status === 429 || resp.status === 403 || resp.status >= 500) && attempts < maxRetries && !(resp.status === 429 && hostBudget.hostOfUrl(url))) {
        attempts++;
        await new Promise((r) => setTimeout(r, 1500 * attempts));
        continue;
      }
      const body = await safeReadText(resp);
      throw new Error(`HTTP ${resp.status} ${resp.statusText} for ${url}. Body: ${(body || "").slice(0, 400)}`);
    }

    return { notModified: false, json: await resp.json(), etag: resp.headers.get("etag") || null, stale: staleReread.staleAnswer(resp.headers), age: staleReread.ageOf(resp.headers) };
  }
}

async function safeReadText(resp) {
  try {
    return await resp.text();
  } catch {
    return "";
  }
}

/**
 * ----------------------------
 * WORKDAY
 * Public career sites at https://<tenant>.wd<N>.myworkdayjobs.com/<site> expose
 * the same JSON the page itself loads:
 *   POST <base>/wday/cxs/<tenant>/<site>/jobs  {limit, offset, searchText, appliedFacets}
 *   GET  <base>/wday/cxs/<tenant>/<site>/job/<path>  → jobPostingInfo (startDate, jobDescription, …)
 * The list is newest-first but only carries "Posted Today"-style text, so new
 * jobs are detected by req ID: walk the list until a page has no unseen IDs,
 * remembering seen IDs in users/{uid}/feedState/{feedId}. Details (real posting
 * date + full description) are fetched only for unseen jobs.
 * ----------------------------
 */
const workdayLimiter = pLimit(WORKDAY_CONCURRENCY);

/**
 * Accepts a career-page URL in any of the shapes people copy from the browser:
 *   https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite
 *   https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/details/...
 * Returns null when the host is not a Workday career site.
 */
function parseWorkdayFeedUrl(feedUrl) {
  let u;
  try {
    u = new URL(String(feedUrl || "").trim());
  } catch {
    return null;
  }
  const hostMatch = u.hostname.match(/^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/i);
  if (!hostMatch) return null;
  const tenant = hostMatch[1];
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length && /^[a-z]{2}-[A-Z]{2}$/.test(parts[0])) parts.shift(); // locale segment
  const site = parts[0];
  if (!site || site === "wday") return null;
  const base = `https://${u.hostname}`;
  return {
    tenant,
    site,
    apiBase: `${base}/wday/cxs/${tenant}/${site}`,
    careerUrl: `${base}/${site}`,
  };
}

async function workdayFetchJson(url, { method = "GET", body = null, maxRetries = 3 } = {}) {
  return workdayLimiter(async () => {
    let attempts = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      gateCheck();
      if (Date.now() < fetchGate.workdayCoolUntil) throw deferErr("Workday is rate-limiting; read on a later run");
      const resp = await fetch(url, {
        // One hung board must not hold up the whole run (default is ~5 minutes).
        signal: AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS),
        method,
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          // Some tenants (GEICO, Truist, Choice Hotels, ODFL) answer 500 without it.
          "accept-language": "en-US",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (resp.ok) return await resp.json();
      // A bot check (Cloudflare's challenge page), not a rate limit: this company's site is read by Chrome
      // (exports.workdayReader). Nothing to wait out, and no other company is affected.
      if ((resp.status === 429 || resp.status === 403) && (resp.headers.get("cf-mitigated") || /text\/html/i.test(resp.headers.get("content-type") || ""))) {
        await resp.arrayBuffer().catch(() => {});
        throw Object.assign(deferErr("Workday answered with a bot check; this company is read by Chrome"), { challenge: true });
      }
      if (resp.status === 429) {
        // Waiting in the slot made it worse: every tenant sits behind the same throttle.
        await resp.arrayBuffer().catch(() => {});
        fetchGate.workdayCoolUntil = Date.now() + WORKDAY_COOLDOWN_MS;
        logger.warn(`Workday 429 on ${url}; no Workday calls for ${WORKDAY_COOLDOWN_MS / 60000} minutes`);
        throw deferErr("Workday is rate-limiting; read on a later run");
      }

      const retryable = resp.status >= 500;
      if (retryable && attempts < maxRetries) {
        attempts++;
        // 429 is Workday's edge throttling — back off harder than fetchJson does.
        await new Promise((r) => setTimeout(r, (resp.status === 429 ? 5000 : 1500) * attempts));
        continue;
      }
      const text = await safeReadText(resp);
      throw new Error(`HTTP ${resp.status} ${resp.statusText} for ${url}. Body: ${(text || "").slice(0, 200)}`);
    }
  });
}

/** "Posted Today" → 0, "Posted Yesterday" → 1, "Posted 3 Days Ago" → 3, "Posted 30+ Days Ago" → 30. Unknown → null. */
function parseWorkdayPostedAgeDays(postedOn) {
  const s = String(postedOn || "").toLowerCase();
  if (!s) return null;
  if (s.includes("today")) return 0;
  if (s.includes("yesterday")) return 1;
  const m = s.match(/(\d+)\+?\s*days?/);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Cheap pre-filter on the list row's locationsText so we don't spend a detail
 * request on Bengaluru. Ambiguous rows ("2 Locations", bare "Remote") pass and
 * are decided after the detail fetch from the country code.
 */
function workdayLocationLooksUS(locationsText) {
  const text = String(locationsText || "").trim();
  if (!text) return true;
  if (/^\d+\s+locations?$/i.test(text)) return true;
  // US wording first: "Remote - USA/Canada" and "Albuquerque, New Mexico" were
  // dropped as foreign and their IDs marked seen for good (2026-11-12).
  if (/\b(united states|usa|us)\b|\bu\.s\.(a\.?)?/i.test(text)) return true;
  if (NON_US_LOCATION_RE.test(text)) return jobMatchesLocationFilter({ locationTokens: extractLocationTokens(text) });
  if (/\bremote\b/i.test(text)) return true;
  return jobMatchesLocationFilter({ locationTokens: extractLocationTokens(text) });
}

// The list row's small print usually begins with the requisition id, but the employer chooses what it shows: a place
// at Nationwide and Raymond James, an application deadline at the University of Wisconsin, a department at Energy
// Transfer. Taken for the id, one job in "Virginia" made every later job there one already seen, and one already
// applied to (found 2027-01-01). So a line counts only when it reads as an id or its number is in the posting's own
// address; failing that, the id at the end of that address is used, without the "-1" of a second copy.
const WORKDAY_REQ_ID_RE = /^(?=.*\d{3})[A-Za-z0-9][A-Za-z0-9._#-]*$/;
function workdayReqIdFromRow(row) {
  const path = String(row?.externalPath || "").replace(/[?#].*$/, "");
  const tail = path.includes("_") ? path.split("_").pop() : "";
  const lines = (Array.isArray(row?.bulletFields) ? row.bulletFields : []).map((x) => String(x ?? "").trim()).filter(Boolean);
  const digits = (x) => x.replace(/\D/g, "");
  const inTail = (x) => digits(x).length >= 3 && digits(tail).includes(digits(x));
  const id = lines.find((x) => !/[/,;]/.test(x) && inTail(x)) || lines.find((x, i) => (i === 0 || !tail) && WORKDAY_REQ_ID_RE.test(x));
  return id || tail.replace(/-\d{1,2}$/, "") || lines[0] || null;
}

/**
 * ----------------------------
 * ID-TRACKED SOURCES — shared core
 * ----------------------------
 * Walks a newest-first list until a page has nothing new inside the TTL
 * window, fetches details only for unseen, plausibly-US rows, and remembers
 * seen IDs in users/{uid}/feedState/{feedId}. Returns [{ row, detail }] for the
 * source adapter to shape for normalizeJobMinimal.
 *
 * First run for a feed = seed: every ID in the window is marked seen, but only
 * postings from today are processed, so a new feed doesn't flood scoring.
 * Per-run caps leave the overflow unseen; it drains on the following runs.
 *
 * Adapter contract:
 *   fetchPage(offset) → { rows: [{ id, ageDays, looksUS, raw }], total }
 *     rows newest first; ageDays null when unknown (treated as in-window)
 *   fetchDetail(row)   → detail object or null (failures are logged, not thrown)
 *   keep(row, detail)  → false to drop after the detail fetch (country code,
 *                        posting date disagreeing with the list)
 */
async function fetchNewJobsById({ userId, feedId, now, runBudget, source, label, pageSize, fetchPage, fetchDetail, keep, harvest = null, deferSeen = null, prefer = null }) {
  // harvest = { maxAgeDays, wantRow(row) }: a one-off catch-up (scripts/harvest-week.mjs).
  // It ignores what was already seen, reaches back maxAgeDays, fetches details
  // only for rows wantRow() accepts, has no per-feed cap, and never seeds state.
  // The first page comes before the list of seen ids: when it is the page a pass of this instance already found
  // nothing new behind, the walk ends here and the list is not read (lib/syncPipeline.cjs isSettled; this read was
  // 430,000 documents a day). A catch-up always walks.
  const settleKey = `${userId}|${feedId}`;
  const firstPage = harvest ? null : await fetchPage(0);
  const firstFp = firstPage ? pipeline.pageFingerprint(firstPage) : "";
  if (firstFp && pipeline.isSettled(settleKey, firstFp)) return [];
  const stateRef = db.collection("users").doc(userId).collection("feedState").doc(feedId);
  const stateSnap = await stateRef.get();
  const state = stateSnap.exists ? stateSnap.data() : null;
  const seen = { ...(state?.seenIds || {}) };
  const isFirstRun = !state && !harvest;
  const todayIso = now.toDate().toISOString().slice(0, 10);
  const windowDays = harvest ? harvest.maxAgeDays : ID_SOURCE_MAX_AGE_DAYS;
  const maxAgeToProcess = isFirstRun ? 0 : windowDays;

  const candidates = []; // unseen, in-window, plausibly-US rows, newest first
  const newlySeen = {}; // id → first-seen date; rows retired without a detail fetch
  let offset = 0;
  let pages = 0;
  let total = null;

  while (pages < (harvest ? ID_SOURCE_MAX_PAGES * 4 : ID_SOURCE_MAX_PAGES)) {
    const page = pages === 0 && firstPage ? firstPage : await fetchPage(offset);
    pages++;
    const rows = Array.isArray(page?.rows) ? page.rows : [];
    if (total == null) total = Number(page?.total) || 0;
    if (rows.length === 0) break;

    let unseenInWindow = 0;
    let reachedOldRows = false;
    for (const row of rows) {
      const id = row.id;
      if (!id || (!harvest && seen[id]) || newlySeen[id]) continue;

      if (row.ageDays != null && row.ageDays > windowDays) {
        // Older than the TTL window. Not recorded: age alone retires it on every
        // later run, which keeps feedState small (in-window IDs only).
        reachedOldRows = true;
        continue;
      }
      unseenInWindow++;
      if (harvest) {
        if (row.looksUS && harvest.wantRow(row)) candidates.push(row);
        continue;
      }
      if ((row.ageDays != null && row.ageDays > maxAgeToProcess) || !row.looksUS) {
        newlySeen[id] = todayIso;
        continue;
      }
      // Boards whose list carries no dates (Taleo, iCIMS, Avature, …): the seed
      // run only remembers what is already posted; later runs process new IDs.
      if (isFirstRun && row.ageDays == null && extraBoards.has(source)) {
        newlySeen[id] = todayIso;
        continue;
      }
      candidates.push(row);
    }

    // Newest-first list: a page with nothing new in the window means every
    // page below it is known (or too old) as well.
    if (unseenInWindow === 0 || reachedOldRows) break;
    offset += pageSize;
    if (total && offset >= total) break;
  }

  const feedCap = harvest ? candidates.length : Math.max(0, Math.min(ID_SOURCE_MAX_NEW_PER_FEED, runBudget.remaining));
  // More new postings than one read takes (CVS Health lists hundreds of store jobs a day): the ones of the person's
  // job types first, newest first inside each group, and the rest on the next reads.
  const ordered = prefer && candidates.length > feedCap ? [...candidates.filter(prefer), ...candidates.filter((r) => !prefer(r))] : candidates;
  const toProcess = ordered.slice(0, feedCap);
  runBudget.remaining -= toProcess.length;

  const results = [];
  await Promise.all(
    toProcess.map(async (row) => {
      let detail = null;
      try {
        detail = await fetchDetail(row);
      } catch (e) {
        if (e?.code === "JW_DEFER") return; // left unseen: the next run fetches it
        // Written without a description; scoring retries via fetchJobDescription.
        logger.warn(`${label} detail failed feedId=${feedId} id=${row.id}: ${e.message}`);
      }
      newlySeen[row.id] = todayIso;
      if (!keep(row, detail)) return;
      results.push({ row, detail });
    })
  );

  // A catch-up only adds the IDs it fetched to an existing state (so the
  // normal sync doesn't fetch them again); a feed with no state seeds normally.
  if ((isFirstRun || Object.keys(newlySeen).length > 0) && !(harvest && (!state || harvest.dryRun))) {
    const mark = { feedId, stateRef, source, prevSeen: seen, newlySeen, keptIds: results.map((r) => r.row.id), total, isFirstRun, now };
    // The sync stores the marks itself once the jobs are written (review,
    // 2026-12-05: marked here, a job whose write then failed was never fetched again).
    if (deferSeen) deferSeen.push(mark);
    else await commitSeen(mark);
  }

  // Nothing on the first page was new and nothing was put off: the same page next time needs no look at the list.
  if (!harvest) pipeline.settle(settleKey, firstFp, !!state && candidates.length === 0 && Object.keys(newlySeen).length === 0);

  logger.info(
    `${label} feedId=${feedId}: pages=${pages} listed=${total} ` +
    `candidates=${candidates.length} processed=${toProcess.length} kept=${results.length}` +
    `${isFirstRun ? " (seed run)" : ""}${candidates.length > toProcess.length ? " (capped, rest next run)" : ""}`
  );
  return results;
}

/** Stores an ID-tracked feed's seen ids (see fetchNewJobsById). writeFailed:
 *  a job of this feed could not be written; the ids of the jobs it returned
 *  stay unseen (lib/syncPipeline.cjs seenAfterRun). */
async function commitSeen({ stateRef, source, prevSeen, newlySeen, keptIds, total, isFirstRun, now }, { writeFailed = false } = {}) {
  // Drop IDs first seen long ago — the age rule retires them without a lookup.
  const pruneBefore = new Date(now.toMillis() - ID_SOURCE_SEEN_RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
  const merged = pipeline.seenAfterRun(prevSeen, newlySeen, keptIds, { writeFailed, pruneBefore });
  await stateRef.set(
    {
      source,
      seenIds: merged,
      seenCount: Object.keys(merged).length,
      listedTotal: total,
      updatedAt: now,
      ...(isFirstRun ? { seededAt: now } : {}),
    },
    // mergeFields replaces seenIds whole: with { merge: true } the map was
    // merged key by key, so pruned IDs were never removed and the doc grew
    // until Firestore refused it (CVS Health, failing from Nov 7).
    { mergeFields: ["source", "seenIds", "seenCount", "listedTotal", "updatedAt", ...(isFirstRun ? ["seededAt"] : [])] }
  );
}

/** Days between an ISO date (YYYY-MM-DD) and now, or null when unparsable. */
function ageDaysFromIsoDate(isoDate, now) {
  if (!isoDate) return null;
  const t = new Date(`${String(isoDate).slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now.toMillis() - t) / 86400000));
}

/**
 * Workday adapter. Returns [{ reqId, list, detail, careerUrl }] for
 * normalizeJobMinimal.
 */
// provided = { page, details, need }: the person's Chrome read Workday (workdayReader):
// page is the first list page ({ total, jobPostings }), details maps externalPath to
// jobPostingInfo; a detail not given is left unseen and its path added to need.
// front = true: read from the employer's own careers site instead (lib/workdayFront.cjs), the same postings and ids.
// targets: the person's job types; their postings are taken first when there are more than one read takes.
async function fetchWorkdayNewJobs({ userId, feedId, url, now, runBudget, harvest = null, provided = null, deferSeen = null, front = false, targets = null }) {
  const maxAge = harvest ? harvest.maxAgeDays : ID_SOURCE_MAX_AGE_DAYS;
  const parsed = parseWorkdayFeedUrl(url);
  if (!parsed) throw new Error(`Not a Workday career site URL: ${url}`);

  const site = front ? workdayFront.reader(parsed, { nowMs: now.toMillis() }) : null;
  const results = await fetchNewJobsById({
    userId, feedId, now, runBudget, harvest, deferSeen,
    source: "workday",
    label: `Workday ${parsed.tenant}/${parsed.site}${front ? " (the employer's own site)" : ""}`,
    pageSize: site ? workdayFront.WF_PAGE : WORKDAY_PAGE_SIZE,
    prefer: targets ? (row) => shouldAssess(String(row.raw?.title || ""), targets).assess : null,
    fetchPage: async (offset) => {
      if (site) return site.page(offset);
      // From Chrome (workdayReader): every page it sent, as one list. When
      // the list ran out while still all new, ask for the next page
      // (provided.needPage); a tenant posting more than 20 between two reads
      // lost the rest (review, 2026-12-05).
      if (provided && offset > 0) {
        const sent = provided.pagesSent || 1;
        const total = Number(provided.page?.total) || 0;
        if (sent < WORKDAY_BROWSER_MAX_PAGES && !(total && sent * WORKDAY_PAGE_SIZE >= total)) provided.needPage = sent * WORKDAY_PAGE_SIZE;
      }
      const page = provided
        ? (offset === 0 ? provided.page : { jobPostings: [], total: provided.page?.total })
        : await workdayFetchJson(`${parsed.apiBase}/jobs`, {
          method: "POST",
          body: { appliedFacets: {}, limit: WORKDAY_PAGE_SIZE, offset, searchText: "" },
        });
      const rows = (Array.isArray(page?.jobPostings) ? page.jobPostings : []).map((raw) => ({
        id: workdayReqIdFromRow(raw),
        ageDays: parseWorkdayPostedAgeDays(raw.postedOn),
        looksUS: workdayLocationLooksUS(raw.locationsText),
        raw,
      }));
      return { rows, total: page?.total };
    },
    fetchDetail: async (row) => {
      if (site) return site.detail(row);
      if (provided) {
        const p = row.raw.externalPath;
        if (!Object.prototype.hasOwnProperty.call(provided.details || {}, p)) { provided.need.push(p); throw deferErr("detail not read yet"); }
        return provided.details[p] || null;
      }
      const d = await workdayFetchJson(`${parsed.apiBase}${row.raw.externalPath}`);
      return d?.jobPostingInfo || null;
    },
    keep: (row, detail) => {
      const alpha2 = detail?.country?.alpha2Code ||
        detail?.jobRequisitionLocation?.country?.alpha2Code || null;
      if (alpha2 && alpha2 !== "US") return false;
      // List said recent; drop if the detail's real posting date disagrees.
      const age = ageDaysFromIsoDate(detail?.startDate, now);
      return age == null || age <= maxAge + 1;
    },
  });
  return results.map(({ row, detail }) => ({ reqId: row.id, list: row.raw, detail, careerUrl: parsed.careerUrl }));
}

/**
 * ----------------------------
 * ORACLE RECRUITING CLOUD
 * Career sites at https://<pod>.fa.<region>.oraclecloud.com/hcmUI/CandidateExperience/<locale>/sites/<site>
 * (Oracle, JPMorgan Chase, Goldman Sachs, Dell, Ford, Texas Instruments, …)
 * expose the REST resources the page uses:
 *   GET <host>/hcmRestApi/resources/latest/recruitingCEJobRequisitions
 *       ?onlyData=true&expand=requisitionList.secondaryLocations
 *       &finder=findReqs;siteNumber=<site>,sortBy=POSTING_DATES_DESC,limit=N,offset=M
 *   GET <host>/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails
 *       ?expand=all&onlyData=true&finder=ById;siteNumber=<site>,Id="<id>"
 * The list carries PostedDate (day) and an exact PrimaryLocationCountry; the
 * detail carries the full posting timestamp and description.
 * ----------------------------
 */
const oracleLimiter = pLimit(ORACLE_CONCURRENCY);

function parseOracleFeedUrl(feedUrl) {
  let u;
  try {
    u = new URL(String(feedUrl || "").trim());
  } catch {
    return null;
  }
  if (!/\.oraclecloud\.com$/i.test(u.hostname)) return null;
  const m = u.pathname.match(/\/hcmUI\/CandidateExperience\/([a-z]{2}(?:-[A-Z]{2})?)\/sites\/([^/?#]+)/i);
  if (!m) return null;
  const site = m[2];
  const base = `https://${u.hostname}`;
  return {
    host: u.hostname,
    site,
    apiBase: `${base}/hcmRestApi/resources/latest`,
    careerUrl: `${base}/hcmUI/CandidateExperience/en/sites/${site}`,
  };
}

async function oracleFetchJson(url, maxRetries = 3) {
  return oracleLimiter(async () => {
    let attempts = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      gateCheck();
      const resp = await fetch(url, {
        // One hung board must not hold up the whole run (default is ~5 minutes).
        signal: AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS),
        headers: {
          accept: "application/json",
          "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
      });
      if (resp.ok) return await resp.json();
      // A budgeted host's 429 (Lever) is not retried: the sync rests the host (lib/hostBudget.cjs).
      const retryable = (resp.status === 429 && !hostBudget.hostOfUrl(url)) || resp.status >= 500;
      if (retryable && attempts < maxRetries) {
        attempts++;
        await new Promise((r) => setTimeout(r, (resp.status === 429 ? 5000 : 1500) * attempts));
        continue;
      }
      const text = await safeReadText(resp);
      throw new Error(`HTTP ${resp.status} ${resp.statusText} for ${url}. Body: ${(text || "").slice(0, 200)}`);
    }
  });
}

function oracleListUrl(parsed, offset) {
  const finder = `findReqs;siteNumber=${parsed.site},sortBy=POSTING_DATES_DESC,limit=${ORACLE_PAGE_SIZE},offset=${offset}`;
  return `${parsed.apiBase}/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=${finder}`;
}

function oracleDetailUrl(parsed, id) {
  return `${parsed.apiBase}/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;siteNumber=${parsed.site},Id=%22${encodeURIComponent(id)}%22`;
}

/** Oracle adapter. Returns [{ id, list, detail, careerUrl }] for normalizeJobMinimal. */
async function fetchOracleNewJobs({ userId, feedId, url, now, runBudget, harvest = null, deferSeen = null }) {
  const maxAge = harvest ? harvest.maxAgeDays : ID_SOURCE_MAX_AGE_DAYS;
  const parsed = parseOracleFeedUrl(url);
  if (!parsed) throw new Error(`Not an Oracle Recruiting Cloud career site URL: ${url}`);

  const results = await fetchNewJobsById({
    userId, feedId, now, runBudget, harvest, deferSeen,
    source: "oracle",
    label: `Oracle ${parsed.host.split(".")[0]}/${parsed.site}`,
    pageSize: ORACLE_PAGE_SIZE,
    fetchPage: async (offset) => {
      const page = await oracleFetchJson(oracleListUrl(parsed, offset));
      const item = Array.isArray(page?.items) ? page.items[0] : null;
      const rows = (Array.isArray(item?.requisitionList) ? item.requisitionList : []).map((raw) => ({
        id: raw.Id != null ? String(raw.Id) : null,
        ageDays: ageDaysFromIsoDate(raw.PostedDate, now),
        // Exact country code on every row; unknown → decide from the detail.
        looksUS: raw.PrimaryLocationCountry ? raw.PrimaryLocationCountry === "US" : true,
        raw,
      }));
      return { rows, total: item?.TotalJobsCount };
    },
    fetchDetail: async (row) => {
      const d = await oracleFetchJson(oracleDetailUrl(parsed, row.id));
      return Array.isArray(d?.items) ? d.items[0] || null : null;
    },
    keep: (row, detail) => {
      const country = detail?.PrimaryLocationCountry || row.raw.PrimaryLocationCountry || null;
      if (country && country !== "US") return false;
      const age = ageDaysFromIsoDate(detail?.ExternalPostedStartDate, now);
      return age == null || age <= maxAge + 1;
    },
  });
  return results.map(({ row, detail }) => ({ id: row.id, list: row.raw, detail, careerUrl: parsed.careerUrl }));
}

/**
 * ----------------------------
 * LEVER, WORKABLE, SMARTRECRUITERS, BAMBOOHR
 * A feed stores the company's public careers page:
 *   lever            https://jobs.lever.co/<company>          (EU: jobs.eu.lever.co)
 *   workable         https://apply.workable.com/<account>
 *   smartrecruiters  https://jobs.smartrecruiters.com/<CompanyId>
 *   bamboohr         https://<company>.bamboohr.com/careers
 * All four are ID-tracked (fetchNewJobsById above): Lever gives only a creation
 * time and Workable only a day, so a "changed in the last 20 minutes" window
 * would miss postings; remembering seen IDs catches each new one once.
 * Lever and Workable lists include the full description (no extra requests);
 * SmartRecruiters (US postings only) and BambooHR need one detail call per new posting.
 * ----------------------------
 */
// The four built-in boards plus the platforms in lib/boards.cjs (PeopleAdmin, NEOGOV, Paycom, ADP, …, and
// Rippling ATS, 2026-12-05: its jobs are also offered to auto-apply, lib/apply/autoApply.cjs).
const BOARD_SOURCES = new Set(["lever", "workable", "smartrecruiters", "bamboohr", ...extraBoards.SOURCES]);
const BOARD_CONCURRENCY = 6;
const SMARTRECRUITERS_PAGE_SIZE = 100;
const boardLimiter = pLimit(BOARD_CONCURRENCY);

/**
 * Accepts the careers page in the shapes people copy (a job's own page, the
 * API URL, or just the company's slug). Returns null when it isn't that board.
 */
function parseBoardFeedUrl(source, feedUrl) {
  const raw = String(feedUrl || "").trim();
  if (!raw) return null;
  if (extraBoards.has(source)) return extraBoards.parse(source, raw);
  // A bare slug: "palantir", "design-pickle", "ServiceNow", "rfbinder".
  const bare = /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw) ? raw : null;
  let host = "";
  let parts = [];
  if (!bare) {
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return null;
    }
    host = u.hostname.toLowerCase();
    parts = u.pathname.split("/").filter(Boolean);
  }

  if (source === "lever") {
    const eu = /(^|\.)eu\.lever\.co$/.test(host);
    let slug = bare;
    if (/^jobs\.(eu\.)?lever\.co$/.test(host)) slug = parts[0];
    else if (/^api\.(eu\.)?lever\.co$/.test(host) && parts[0] === "v0" && parts[1] === "postings") slug = parts[2];
    if (!slug) return null;
    const api = `https://api.${eu ? "eu." : ""}lever.co/v0/postings/${slug}`;
    return { slug, careerUrl: `https://jobs.${eu ? "eu." : ""}lever.co/${slug}`, listUrl: `${api}?mode=json`, api };
  }

  if (source === "workable") {
    let slug = bare;
    if (host === "apply.workable.com") {
      if (parts[0] === "api") slug = parts[parts.indexOf("accounts") + 1] || null;
      else if (parts[0] !== "j") slug = parts[0];
    } else if (/^[a-z0-9-]+\.workable\.com$/.test(host) && !/^(www|apply|jobs)\./.test(host)) {
      slug = host.split(".")[0];
    }
    if (!slug || parts[0] === "j") return null;
    slug = slug.toLowerCase();
    return {
      slug,
      careerUrl: `https://apply.workable.com/${slug}`,
      listUrl: `https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`,
    };
  }

  if (source === "smartrecruiters") {
    let slug = bare;
    if (/^(jobs|careers)\.smartrecruiters\.com$/.test(host)) slug = parts[0];
    else if (host === "api.smartrecruiters.com" && parts[1] === "companies") slug = parts[2];
    if (!slug) return null;
    const api = `https://api.smartrecruiters.com/v1/companies/${slug}/postings`;
    return { slug, careerUrl: `https://jobs.smartrecruiters.com/${slug}`, api };
  }

  if (source === "bamboohr") {
    let slug = bare ? bare.toLowerCase() : null;
    const m = host.match(/^([a-z0-9-]+)\.bamboohr\.com$/);
    if (m && !["www", "api", "app"].includes(m[1])) slug = m[1];
    if (!slug) return null;
    const base = `https://${slug}.bamboohr.com/careers`;
    return { slug, careerUrl: base, listUrl: `${base}/list`, base };
  }
  return null;
}

/** JSON GET with retries. A redirect means the board doesn't exist (BambooHR sends unknown companies to its home page). */
async function boardFetchJson(url, maxRetries = 3) {
  return boardLimiter(async () => {
    let attempts = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      gateCheck();
      const resp = await fetch(url, {
        // One hung board must not hold up the whole run (default is ~5 minutes).
        signal: AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS),
        redirect: "manual",
        headers: {
          accept: "application/json",
          "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
      });
      if (resp.status >= 300 && resp.status < 400) throw new Error(`HTTP 404 Not Found for ${url}. Body: redirected, no job board here`);
      if (resp.ok) return await resp.json();
      // A budgeted host's 429 (Lever) is not retried: the sync rests the host (lib/hostBudget.cjs).
      const retryable = (resp.status === 429 && !hostBudget.hostOfUrl(url)) || resp.status >= 500;
      if (retryable && attempts < maxRetries) {
        attempts++;
        await new Promise((r) => setTimeout(r, (resp.status === 429 ? 5000 : 1500) * attempts));
        continue;
      }
      const text = await safeReadText(resp);
      throw new Error(`HTTP ${resp.status} ${resp.statusText} for ${url}. Body: ${(text || "").slice(0, 200)}`);
    }
  });
}

const ageDaysFromMs = (ms, now) => (Number(ms) > 0 ? Math.max(0, Math.floor((now.toMillis() - Number(ms)) / 86400000)) : null);
const isUSCountry = (c) => /^(us|usa|united states(?: of america)?)$/i.test(String(c || "").trim());

/** Lever: the whole board in one request, descriptions included. */
function leverRow(raw, now) {
  const locs = [...(raw.categories?.allLocations || []), raw.categories?.location].filter(Boolean).join("; ");
  return {
    id: raw.id ? String(raw.id) : null,
    ageDays: ageDaysFromMs(raw.createdAt, now),
    looksUS: raw.country ? isUSCountry(raw.country) : workdayLocationLooksUS(locs),
    raw,
  };
}

/** Workable: the whole board in one request (?details=true adds descriptions). */
function workableRow(raw, now) {
  // `hidden` only hides the address on the posting page; the location still applies.
  const locs = Array.isArray(raw.locations) ? raw.locations : [];
  const us = locs.some((l) => l.countryCode === "US" || isUSCountry(l.country)) || isUSCountry(raw.country);
  const anyCountry = locs.some((l) => l.countryCode || l.country) || raw.country;
  return {
    id: raw.shortcode ? String(raw.shortcode) : null,
    ageDays: ageDaysFromIsoDate(raw.published_on || raw.created_at, now),
    looksUS: us || !anyCountry,
    raw,
  };
}

/**
 * Lever's description opens with the company blurb; the role, the requirement
 * lists and the closing notes (often work authorization) come after. Stored
 * descriptions are cut at DESCRIPTION_MAX_CHARS, so put the blurb last.
 */
function leverDescriptionHtml(p) {
  if (!p) return "";
  const lists = Array.isArray(p.lists) ? p.lists.map((l) => `<p>${l.text || ""}</p><ul>${l.content || ""}</ul>`) : [];
  const parts = p.descriptionBody != null ? [p.descriptionBody, ...lists, p.additional, p.opening] : [p.description, ...lists, p.additional];
  return parts.filter(Boolean).join("\n");
}

/** Fetch new postings from one of BOARD_SOURCES. Returns [{ id, list, detail, parsed }] for normalizeJobMinimal. */
async function fetchBoardNewJobs(source, { userId, feedId, url, now, runBudget, harvest = null, deferSeen = null }) {
  const maxAge = harvest ? harvest.maxAgeDays : ID_SOURCE_MAX_AGE_DAYS;
  const parsed = parseBoardFeedUrl(source, url);
  if (!parsed) throw new Error(`Not a ${source} careers page URL: ${url}`);

  // Lever, Workable and BambooHR return the whole board at once.
  const wholeBoard = (load) => async (offset) => {
    if (offset > 0) return { rows: [], total: 0 };
    const rows = await load();
    return { rows, total: rows.length };
  };
  const recentEnough = (isoDay) => {
    const age = ageDaysFromIsoDate(isoDay, now);
    return age == null || age <= maxAge + 1;
  };

  const adapters = {
    lever: {
      fetchPage: wholeBoard(async () => {
        const list = await boardFetchJson(parsed.listUrl);
        return (Array.isArray(list) ? list : []).map((raw) => leverRow(raw, now));
      }),
      fetchDetail: async (row) => row.raw,
      keep: () => true,
    },
    workable: {
      fetchPage: wholeBoard(async () => {
        const board = await boardFetchJson(parsed.listUrl);
        return (Array.isArray(board?.jobs) ? board.jobs : []).map((raw) => workableRow(raw, now));
      }),
      fetchDetail: async (row) => row.raw,
      keep: () => true,
    },
    smartrecruiters: {
      // US postings only, newest first.
      fetchPage: async (offset) => {
        const page = await boardFetchJson(`${parsed.api}?country=us&limit=${SMARTRECRUITERS_PAGE_SIZE}&offset=${offset}`);
        const rows = (Array.isArray(page?.content) ? page.content : []).map((raw) => ({
          id: raw.id ? String(raw.id) : null,
          ageDays: ageDaysFromIsoDate(raw.releasedDate, now),
          looksUS: !raw.location?.country || isUSCountry(raw.location.country),
          raw,
        }));
        return { rows, total: page?.totalFound };
      },
      fetchDetail: async (row) => boardFetchJson(`${parsed.api}/${encodeURIComponent(row.id)}`),
      keep: (row, detail) => detail?.active !== false && recentEnough(detail?.releasedDate || row.raw.releasedDate),
    },
    bamboohr: {
      // The list has no dates; the detail has datePosted and the country.
      fetchPage: wholeBoard(async () => {
        const list = await boardFetchJson(parsed.listUrl);
        return (Array.isArray(list?.result) ? list.result : []).map((raw) => ({
          id: raw.id != null ? String(raw.id) : null,
          ageDays: null,
          looksUS: raw.atsLocation?.country ? isUSCountry(raw.atsLocation.country) : true,
          raw,
        }));
      }),
      fetchDetail: async (row) => (await boardFetchJson(`${parsed.base}/${encodeURIComponent(row.id)}/detail`))?.result?.jobOpening || null,
      keep: (row, detail) => {
        const country = detail?.location?.addressCountry || detail?.atsLocation?.country || null;
        if (country && !isUSCountry(country)) return false;
        return recentEnough(detail?.datePosted);
      },
    },
  };

  const extra = extraBoards.has(source)
    ? extraBoards.adapter(source, parsed, { now, maxAge, ageDaysFromIsoDate, isUSCountry, looksUS: workdayLocationLooksUS, recentEnough, harvest: !!harvest })
    : null;
  const results = await fetchNewJobsById({
    userId, feedId, now, runBudget, harvest, deferSeen,
    source,
    label: `${source} ${parsed.slug}`,
    pageSize: extra ? extra.pageSize : source === "smartrecruiters" ? SMARTRECRUITERS_PAGE_SIZE : Number.MAX_SAFE_INTEGER,
    ...(extra ? { fetchPage: extra.fetchPage, fetchDetail: extra.fetchDetail, keep: extra.keep } : adapters[source]),
  });
  return results.map(({ row, detail }) => ({ id: row.id, list: row.raw, detail, parsed }));
}

/** Shape a BOARD_SOURCES posting like the other sources' jobs. */
function normalizeBoardJob(source, rawJob, { companyName, companyKey, now }) {
  const { id: externalId, list = {}, detail, parsed } = rawJob;
  if (!externalId) return null;
  const d = detail || {};
  const meta = {};
  let title = null;
  let jobUrl = null;
  let locParts = [];
  let us = false;
  let remote = false;
  let workplaceType = null;
  let sourceUpdatedTs = null;
  let postedDay = null;
  let html = "";

  if (source === "lever") {
    const c = list.categories || {};
    title = list.text || null;
    jobUrl = list.hostedUrl || `${parsed.careerUrl}/${externalId}`;
    locParts = c.allLocations?.length ? c.allLocations : [c.location].filter(Boolean);
    us = isUSCountry(list.country);
    workplaceType = list.workplaceType && list.workplaceType !== "unspecified" ? list.workplaceType : null;
    remote = workplaceType === "remote";
    sourceUpdatedTs = Number(list.createdAt) > 0 ? admin.firestore.Timestamp.fromMillis(Number(list.createdAt)) : null;
    if (c.team) meta["Team"] = c.team;
    if (c.department) meta["Department"] = c.department;
    if (c.commitment) meta["Commitment"] = c.commitment;
    const pay = list.salaryRange;
    if (pay?.min && pay?.max) meta["Salary"] = `${pay.currency || ""} ${pay.min}–${pay.max}${pay.interval ? ` ${pay.interval}` : ""}`.trim();
    html = leverDescriptionHtml(list);
  } else if (source === "workable") {
    title = list.title || null;
    jobUrl = list.url || list.shortlink || `${parsed.careerUrl}/j/${externalId}`;
    const locs = Array.isArray(list.locations) && list.locations.length ? list.locations : [list];
    locParts = locs.map((l) => [l.city, l.region || l.state, l.country].filter(Boolean).join(", ")).filter(Boolean);
    us = locs.some((l) => l.countryCode === "US" || isUSCountry(l.country));
    remote = Boolean(list.telecommuting);
    workplaceType = remote ? "remote" : null;
    postedDay = list.published_on || list.created_at || null;
    if (list.employment_type) meta["Employment Type"] = list.employment_type;
    if (list.department) meta["Department"] = list.department;
    html = list.description || "";
  } else if (source === "smartrecruiters") {
    const loc = d.location || list.location || {};
    title = d.name || list.name || null;
    jobUrl = d.postingUrl || `${parsed.careerUrl}/${externalId}`;
    locParts = [loc.fullLocation || [loc.city, loc.region, loc.country && loc.country.toUpperCase()].filter(Boolean).join(", ")].filter(Boolean);
    us = isUSCountry(loc.country);
    remote = Boolean(loc.remote);
    workplaceType = loc.remote ? "remote" : loc.hybrid ? "hybrid" : null;
    sourceUpdatedTs = toTimestampOrNull(d.releasedDate || list.releasedDate);
    const t = d.typeOfEmployment || list.typeOfEmployment;
    if (t?.label) meta["Employment Type"] = t.label;
    const lvl = d.experienceLevel || list.experienceLevel;
    if (lvl?.label && lvl.id !== "not_applicable") meta["Experience Level"] = lvl.label;
    if ((d.function || list.function)?.label) meta["Function"] = (d.function || list.function).label;
    if (d.refNumber || list.refNumber) meta["Req ID"] = d.refNumber || list.refNumber;
    const s = d.jobAd?.sections || {};
    html = [s.jobDescription, s.qualifications, s.additionalInformation, s.companyDescription]
      .filter((x) => x?.text).map((x) => `<p>${x.title || ""}</p>${x.text}`).join("\n");
  } else if (source === "bamboohr") {
    const loc = d.location?.city || d.location?.state ? d.location : list.location || {};
    const ats = d.atsLocation || list.atsLocation || {};
    title = d.jobOpeningName || list.jobOpeningName || null;
    jobUrl = d.jobOpeningShareUrl || `${parsed.careerUrl}/${externalId}`;
    const country = d.location?.addressCountry || ats.country || null;
    locParts = [[loc.city || ats.city, loc.state || ats.state || ats.province, country].filter(Boolean).join(", ")].filter(Boolean);
    us = isUSCountry(country);
    remote = Boolean(d.isRemote ?? list.isRemote) || String(d.locationType ?? list.locationType) === "1";
    workplaceType = remote ? "remote" : String(d.locationType ?? list.locationType) === "2" ? "hybrid" : null;
    postedDay = d.datePosted || null;
    if (d.departmentLabel || list.departmentLabel) meta["Department"] = d.departmentLabel || list.departmentLabel;
    if (d.employmentStatusLabel || list.employmentStatusLabel) meta["Employment Type"] = d.employmentStatusLabel || list.employmentStatusLabel;
    if (d.compensation) meta["Compensation"] = String(d.compensation);
    html = d.description || "";
  } else if (extraBoards.has(source)) {
    const n = extraBoards.normalize(source, parsed, rawJob, { now, ageDaysFromIsoDate, isUSCountry, looksUS: workdayLocationLooksUS });
    if (!n) return null;
    title = n.title;
    jobUrl = n.jobUrl;
    locParts = n.locParts;
    us = Boolean(n.us);
    remote = Boolean(n.remote);
    workplaceType = n.workplaceType || (remote ? "remote" : null);
    sourceUpdatedTs = n.postedIso ? toTimestampOrNull(n.postedIso) : null;
    postedDay = sourceUpdatedTs ? null : n.postedDay || null;
    Object.assign(meta, n.meta || {});
    html = n.html || "";
  }

  // Day-precision dates: postings from today are stamped with the detection
  // time so they sort with other sources' fresh jobs (as for Workday).
  if (!sourceUpdatedTs && postedDay) {
    const day = String(postedDay).slice(0, 10);
    sourceUpdatedTs = ageDaysFromIsoDate(day, now) === 0 ? now : toTimestampOrNull(`${day}T00:00:00Z`);
    meta["Posted"] = day;
  }
  sourceUpdatedTs = sourceUpdatedTs || now;

  const locationName = locParts.join("; ") || (remote && us ? "Remote - United States" : null);
  const locationTokens = extractLocationTokens(locationName);
  // "Remote" or a bare city has no US token; the board's country says US.
  if (us && !locationTokens.includes("United States")) locationTokens.push("United States");

  const job = {
    jobDocId: makeJobDocId({ source, companyKey, externalId }),
    source,
    companyKey,
    companyName,
    externalId,
    title,
    jobUrl,
    locationName,
    locationTokens,
    stateCodes: extractStateCodes(locationTokens),
    workplaceType,
    isRemote: remote ? true : null,
    sourceUpdatedTs,
    sourceUpdatedIso: sourceUpdatedTs.toDate().toISOString(),
    meta,
    fullDescription: html ? stripHtml(html) : null,
    mapLocation: normalizeToMapLocation(locParts[0] || locationName),
  };
  // Lever and SmartRecruiters give their parts separately (descPartsOf); the others give one piece of HTML.
  return source === "lever" || source === "smartrecruiters" ? job : attachDescParts(job, [{ html }]);
}

/** A board posting's description, for scoring when it wasn't captured at sync. */
async function fetchBoardDescription(source, externalId, feedUrl) {
  const parsed = parseBoardFeedUrl(source, feedUrl);
  if (!parsed || !externalId) return null;
  if (extraBoards.has(source)) {
    const html = await extraBoards.description(source, parsed, externalId, {});
    return html ? stripHtml(html) : null;
  }
  const id = encodeURIComponent(externalId);
  if (source === "lever") {
    const html = leverDescriptionHtml(await boardFetchJson(`${parsed.api}/${id}?mode=json`));
    return html ? stripHtml(html) : null;
  }
  if (source === "workable") {
    const j = await boardFetchJson(`https://apply.workable.com/api/v2/accounts/${parsed.slug}/jobs/${id}`);
    const html = [j?.description, j?.requirements, j?.benefits].filter(Boolean).join("\n");
    return html ? stripHtml(html) : null;
  }
  if (source === "smartrecruiters") {
    const s = (await boardFetchJson(`${parsed.api}/${id}`))?.jobAd?.sections || {};
    const html = [s.jobDescription, s.qualifications, s.additionalInformation].filter((x) => x?.text).map((x) => x.text).join("\n");
    return html ? stripHtml(html) : null;
  }
  if (source === "bamboohr") {
    const html = (await boardFetchJson(`${parsed.base}/${id}/detail`))?.result?.jobOpening?.description;
    return html ? stripHtml(html) : null;
  }
  return null;
}

/**
 * ----------------------------
 * NORMALIZATION (MINIMAL)
 * - NO contentHtml, NO isRemote, NO applyUrl
 * ----------------------------
 */
/** The description as the board gave it, kept beside the job for lib/jdExtract.cjs. Not enumerable: never stored, never copied. */
function attachDescParts(job, parts, apiPay = null) {
  const ps = (parts || []).filter((p) => p && p.html);
  if (job && ps.length) Object.defineProperties(job, { descParts: { value: ps, enumerable: false, configurable: true }, descApiPay: { value: apiPay || null, enumerable: false, configurable: true } });
  return job;
}

/** The parts of a posting's description, with the board's own headings and labels where it has them. */
function descPartsOf(rawJob, source) {
  if (BOARD_SOURCES.has(source)) {
    const list = rawJob.list || {}, d = rawJob.detail || {};
    if (source === "lever") return [{ html: list.descriptionBody != null ? list.descriptionBody : list.description }, ...(Array.isArray(list.lists) ? list.lists.map((l) => ({ head: l.text || null, html: `<ul>${l.content || ""}</ul>` })) : []), { html: list.additional }, { html: list.descriptionBody != null ? list.opening : null }];
    if (source === "smartrecruiters") { const x = d.jobAd?.sections || {}; return [{ label: "company", html: x.companyDescription?.text }, { label: "job", html: x.jobDescription?.text }, { label: "job", head: x.qualifications?.title || "Qualifications", html: x.qualifications?.text }, { html: x.additionalInformation?.text }]; }
    return null; // the other boards: normalizeBoardJob attaches its html
  }
  if (source === "oracle") { const d = rawJob.detail || {}; return [{ label: "job", html: d.ExternalDescriptionStr || rawJob.list?.ShortDescriptionStr }, { label: "job", head: "Responsibilities", html: d.ExternalResponsibilitiesStr }, { label: "job", head: "Qualifications", html: d.ExternalQualificationsStr }]; }
  if (source === "workday") return [{ html: rawJob.detail?.jobDescription }];
  if (source.includes("greenhouse")) { const c = String(rawJob.content || rawJob.description || ""); return [{ html: /<[a-z]/i.test(c) ? c : jdExtract.decode(c) }]; }
  if (source.includes("ashby")) return [{ html: rawJob.descriptionHtml || null }];
  return null;
}

function normalizeJobMinimal(rawJob, ctx) {
  const job = withPlace(normalizeJobFields(rawJob, ctx), rawJob, ctx);
  if (!job || job.descParts) return job;
  try {
    const source = String(ctx.source || "");
    const apiPay = source.includes("ashby") ? rawJob.compensation?.compensationTierSummary || rawJob.compensation?.scrapeableCompensationSalarySummary || null : null;
    return attachDescParts(job, descPartsOf(rawJob, source), apiPay);
  } catch { return job; }
}

/** Where the job is, read once (lib/jobPlace.cjs): the board's countries, the location text, then the description. */
function withPlace(job, rawJob, ctx) {
  if (!job) return job;
  try {
    job.countries = jobPlace.countriesOf(rawJob, String(ctx?.source || ""));
    job.place = placeOfJob(job);
  } catch (err) { logger.warn(`place not read for ${job.jobDocId}: ${err?.message || err}`); }
  return job;
}
const usWording = (s) => US_SIGNAL_RE.test(String(s || "").replace(NON_US_WORDING_RE, " ").replace(/[-–—_]+/g, " "));
function placeOfJob(job) {
  return jobPlace.placeOfJob(job, { textInUS: jobMatchesLocationFilter, abroadOnly: locationOnlyAbroad, usWording, titleAbroad: titleNamesNonUS });
}
/** In the US by the job's place when it has one (read at intake), else by its location text. */
function jobInUS(job) {
  return job?.place && typeof job.place.inUS === "boolean" ? job.place.inUS : jobMatchesLocationFilter(job);
}

function normalizeJobFields(rawJob, ctx) {
  const { source, companyName, companyKey, now, url } = ctx;
  if (!rawJob || typeof rawJob !== "object") return null;

  if (BOARD_SOURCES.has(source)) return normalizeBoardJob(source, rawJob, ctx);

  if (source === "oracle") {
    // rawJob comes from fetchOracleNewJobs: { id, list, detail, careerUrl }.
    // `detail` is null when the detail fetch failed; the list row is enough to
    // write the job, and scoring will re-fetch the description.
    const list = rawJob.list || {};
    const detail = rawJob.detail || {};
    const externalId = rawJob.id || (list.Id != null ? String(list.Id) : null);
    const jobUrl = externalId && rawJob.careerUrl ? `${rawJob.careerUrl}/job/${externalId}` : null;
    if (!externalId && !jobUrl) return null;

    const title = detail.Title || list.Title || null;

    const locParts = [];
    const primary = detail.PrimaryLocation || list.PrimaryLocation;
    if (primary) locParts.push(String(primary));
    const secondary = Array.isArray(detail.secondaryLocations) ? detail.secondaryLocations
      : (Array.isArray(list.secondaryLocations) ? list.secondaryLocations : []);
    for (const l of secondary) {
      const name = l && (l.Name || l.LocationName);
      if (name) locParts.push(String(name));
    }
    const locationName = locParts.join("; ") || null;
    const locationTokens = extractLocationTokens(locationName);
    const stateCodes = extractStateCodes(locationTokens);
    const country = detail.PrimaryLocationCountry || list.PrimaryLocationCountry || null;
    // "United States" alone (national remote) has no city/state token; the
    // country code says US, so add the phrase jobMatchesLocationFilter accepts.
    if (country === "US" && !locationTokens.includes("United States")) locationTokens.push("United States");

    // The detail has the real posting timestamp; the list only has the day.
    const postedDay = list.PostedDate ? String(list.PostedDate).slice(0, 10) : null;
    const detailTs = toTimestampOrNull(detail.ExternalPostedStartDate);
    const isToday = ageDaysFromIsoDate(postedDay, now) === 0;
    const sourceUpdatedTs = detailTs || (isToday || !postedDay ? now : toTimestampOrNull(`${postedDay}T00:00:00Z`)) || now;
    const sourceUpdatedIso = sourceUpdatedTs.toDate().toISOString();

    const workplace = detail.WorkplaceType || list.WorkplaceType || null;
    const meta = {};
    if (externalId) meta["Req ID"] = externalId;
    if (postedDay) meta["Posted"] = postedDay;
    if (list.PostingEndDate) meta["Apply By"] = String(list.PostingEndDate).slice(0, 10);
    if (workplace) meta["Workplace Type"] = workplace;
    if (detail.JobFamily || list.JobFamily) meta["Job Family"] = detail.JobFamily || list.JobFamily;
    if (list.JobSchedule) meta["Schedule"] = list.JobSchedule;

    const remote = /remote/i.test(`${workplace || ""} ${locationName || ""}`);
    const descHtml = [
      detail.ExternalDescriptionStr,
      detail.ExternalResponsibilitiesStr,
      detail.ExternalQualificationsStr,
      !detail.ExternalDescriptionStr ? list.ShortDescriptionStr : null,
    ].filter(Boolean).join("\n");
    const fullDescription = descHtml ? stripHtml(descHtml) : null;

    const jobDocId = makeJobDocId({
      source: "oracle",
      companyKey,
      externalId: externalId || jobUrl,
    });

    return {
      jobDocId,
      source: "oracle",
      companyKey,
      companyName,
      externalId,
      title,
      jobUrl,
      locationName,
      locationTokens,
      stateCodes,
      workplaceType: workplace,
      isRemote: remote ? true : null,
      sourceUpdatedTs,
      sourceUpdatedIso,
      meta,
      fullDescription,
      mapLocation: normalizeToMapLocation(primary ? String(primary) : locationName),
    };
  }

  if (source === "workday") {
    // rawJob comes from fetchWorkdayNewJobs: { reqId, list, detail, careerUrl }.
    // `detail` is null when the detail fetch failed; the list row is enough to
    // write the job, and scoring will re-fetch the description.
    const list = rawJob.list || {};
    const detail = rawJob.detail || {};
    const externalId = rawJob.reqId || detail.jobReqId || null;
    const externalPath = list.externalPath ? String(list.externalPath) : null;
    const jobUrl = detail.externalUrl
      ? String(detail.externalUrl)
      : (externalPath && rawJob.careerUrl ? `${rawJob.careerUrl}${externalPath}` : null);
    if (!externalId && !jobUrl) return null;

    const title = detail.title || list.title || null;

    // The detail carries real location descriptors; the list may only say "2 Locations".
    const locParts = [];
    if (detail.location) locParts.push(String(detail.location));
    if (Array.isArray(detail.additionalLocations)) {
      for (const l of detail.additionalLocations) if (l) locParts.push(String(l));
    }
    if (locParts.length === 0 && list.locationsText && !/^\d+\s+locations?$/i.test(list.locationsText)) {
      locParts.push(String(list.locationsText));
    }
    const locationName = locParts.join("; ") || null;
    const locationTokens = extractLocationTokens(locationName);
    const stateCodes = extractStateCodes(locationTokens);
    const alpha2 = detail?.country?.alpha2Code ||
      detail?.jobRequisitionLocation?.country?.alpha2Code || null;
    // "Remote - United States" has no city/state token; the country code says US,
    // so add the phrase jobMatchesLocationFilter already accepts.
    if (alpha2 === "US" && !locationTokens.includes("United States")) locationTokens.push("United States");

    // startDate is the real posting date (day precision, in the tenant's local
    // day). Postings the list flags as "Posted Today" are stamped with the
    // detection time so they sort with other sources' fresh jobs.
    const startIso = detail.startDate ? String(detail.startDate) : null;
    const startTs = startIso ? toTimestampOrNull(`${startIso}T00:00:00Z`) : null;
    const isToday = parseWorkdayPostedAgeDays(list.postedOn) === 0;
    const sourceUpdatedTs = !startTs || isToday ? now : startTs;
    const sourceUpdatedIso = startIso ? `${startIso}T00:00:00.000Z` : now.toDate().toISOString();

    const meta = {};
    if (externalId) meta["Req ID"] = externalId;
    if (detail.timeType) meta["Time Type"] = detail.timeType;
    if (startIso) meta["Posted"] = startIso;
    if (detail.remoteType) meta["Remote Type"] = detail.remoteType;

    const remote = /\bremote\b/i.test(`${locationName || ""} ${detail.remoteType || ""}`);
    const fullDescription = detail.jobDescription ? stripHtml(detail.jobDescription) : null;

    const jobDocId = makeJobDocId({
      source: "workday",
      companyKey,
      externalId: externalId || jobUrl,
    });

    return {
      jobDocId,
      source: "workday",
      companyKey,
      companyName,
      externalId,
      title,
      jobUrl,
      locationName,
      locationTokens,
      stateCodes,
      workplaceType: detail.remoteType || null,
      isRemote: remote ? true : null,
      sourceUpdatedTs,
      sourceUpdatedIso,
      meta,
      fullDescription,
      mapLocation: normalizeToMapLocation(locationName),
    };
  }

  if (source.includes("greenhouse")) {
    const externalId =
      rawJob.id != null ? String(rawJob.id)
        : (rawJob.internal_job_id != null ? String(rawJob.internal_job_id) : null);

    const jobUrl = rawJob.absolute_url ? String(rawJob.absolute_url) : null;
    if (!externalId && !jobUrl) return null;

    const title = rawJob.title ? String(rawJob.title) : null;
    const locationName = rawJob?.location?.name ? String(rawJob.location.name) : null;

    const sourceUpdatedIso = rawJob.updated_at ? String(rawJob.updated_at) : null;
    const sourceUpdatedTs = toTimestampOrNull(sourceUpdatedIso) || now;

    const locationTokens = extractLocationTokens(locationName || "");
    const stateCodes = extractStateCodes(locationTokens);

    const meta = simplifyMetadataArray(rawJob.metadata);

    const jobDocId = makeJobDocId({
      source: "greenhouse",
      companyKey,
      externalId: externalId || jobUrl,
    });

    // Greenhouse sends the posting's HTML escaped (&lt;p&gt;). Unescape it first: stripping tags from the escaped
    // text removed none, so the stored description was half markup and was cut off at 12,000 characters of it.
    const escDesc = String(rawJob.content || rawJob.description || "");
    const rawDesc = /<[a-z]/i.test(escDesc) ? escDesc : jdExtract.decode(escDesc);
    const fullDescription = stripHtml(rawDesc);

    return {
      jobDocId,
      source: "greenhouse",
      companyKey,
      companyName,
      externalId,
      title,
      jobUrl,
      locationName,
      locationTokens,
      stateCodes,
      sourceUpdatedTs,
      sourceUpdatedIso,
      meta,
      fullDescription, // Save directly into Firestore
      mapLocation: normalizeToMapLocation(locationName),
    };
  }

  if (source.includes("ashby")) {
    const externalId =
      rawJob.id != null ? String(rawJob.id)
        : (rawJob.jobId != null ? String(rawJob.jobId) : null);

    const jobUrl = rawJob.jobUrl ? String(rawJob.jobUrl) : (rawJob.url ? String(rawJob.url) : null);
    if (!externalId && !jobUrl) return null;

    const title = rawJob.title ? String(rawJob.title) : null;

    const primaryLoc = rawJob.location ? String(rawJob.location) : null;
    const secondary = Array.isArray(rawJob.secondaryLocations)
      ? rawJob.secondaryLocations
          .map(s => typeof s === "string" ? s : (s?.location ? String(s.location) : null))
          .filter(Boolean)
      : [];
    const combinedLocation = [primaryLoc, ...secondary].filter(Boolean).join("; ");

    // Non-US jobs are dropped by jobMatchesLocationFilter, which keeps a US
    // place listed beside another country. A plain country match here dropped
    // "United States; Canada", "Remote – US or Canada" and "Albuquerque, New
    // Mexico": 821 open US jobs on Ashby boards, about 10 new a day (2026-11-12).

    const sourceUpdatedIso = rawJob.publishedAt ? String(rawJob.publishedAt) : null;
    const sourceUpdatedTs = toTimestampOrNull(sourceUpdatedIso) || now;

    const locationTokens = extractLocationTokens(combinedLocation || "");
    const stateCodes = extractStateCodes(locationTokens);

    const meta = {};
    if (rawJob.employmentType != null) meta["Employment Type"] = rawJob.employmentType;
    if (rawJob.department != null) meta["Department"] = rawJob.department;
    if (rawJob.team != null) meta["Team"] = rawJob.team;

    // Ashby listings include the full JD in the feed response
    const rawDesc = rawJob.descriptionHtml || rawJob.descriptionPlain || rawJob.description || "";
    const fullDescription = stripHtml(rawDesc);

    const jobDocId = makeJobDocId({
      source: "ashbyhq",
      companyKey,
      externalId: externalId || jobUrl,
    });

    return {
      jobDocId,
      source: "ashbyhq",
      companyKey,
      companyName,
      externalId,
      title,
      jobUrl,
      locationName: combinedLocation || primaryLoc || null,
      locationTokens,
      stateCodes,
      workplaceType: rawJob.workplaceType || null,
      isRemote: rawJob.isRemote != null ? Boolean(rawJob.isRemote) : null,
      sourceUpdatedTs,
      sourceUpdatedIso,
      meta,
      fullDescription,
      mapLocation: normalizeToMapLocation(combinedLocation || primaryLoc || null),
    };
  }

  if (
    source.includes("eightfold") ||
    source.includes("microsoft") ||
    source.includes("paypal") ||
    source.includes("netflix")
  ) {
    const externalId = rawJob.id != null ? String(rawJob.id)
      : (rawJob.displayJobId != null ? String(rawJob.displayJobId) : null);

    let domain = "careers.microsoft.com";
    try {
      if (url) {
        const urlObj = new URL(url);
        domain = urlObj.hostname;
      }
    } catch (e) {
      // fallback
    }

    const jobUrl = rawJob.canonicalPositionUrl || (rawJob.positionUrl
      ? `https://${domain}${rawJob.positionUrl}`
      : null);
    if (!externalId && !jobUrl) return null;

    const title = rawJob.name ? String(rawJob.name) : null;

    // Combine locations array into a single string
    const locationsArr = Array.isArray(rawJob.locations) ? rawJob.locations : [];
    const standardizedArr = Array.isArray(rawJob.standardizedLocations) ? rawJob.standardizedLocations : [];
    const locationName = locationsArr.join("; ") || null;

    // postedTs / t_update is epoch seconds
    const updatedEpoch = rawJob.t_update || rawJob.postedTs || 0;
    const sourceUpdatedTs = updatedEpoch
      ? admin.firestore.Timestamp.fromDate(new Date(updatedEpoch * 1000))
      : now;
    const sourceUpdatedIso = updatedEpoch
      ? new Date(updatedEpoch * 1000).toISOString()
      : null;

    // Use standardized locations as tokens (contains city, state abbrev, country)
    const allLocTokens = [...locationsArr, ...standardizedArr];
    const locationTokens = extractLocationTokens(allLocTokens.join("; "));
    const stateCodes = extractStateCodes(locationTokens);

    const meta = {};
    if (rawJob.department) meta["Department"] = rawJob.department;
    if (rawJob.workLocationOption) meta["Work Location"] = rawJob.workLocationOption;
    if (rawJob.displayJobId) meta["Job ID"] = rawJob.displayJobId;

    const sourceName = "eightfold";
    const jobDocId = makeJobDocId({
      source: sourceName,
      companyKey,
      externalId: externalId || jobUrl,
    });

    return {
      jobDocId,
      source: sourceName,
      companyKey,
      companyName,
      externalId,
      title,
      jobUrl,
      locationName,
      locationTokens,
      stateCodes,
      sourceUpdatedTs,
      sourceUpdatedIso,
      meta,
      mapLocation: normalizeToMapLocation(locationName),
    };
  }

  return null;
}

function simplifyMetadataArray(metadata) {
  if (!Array.isArray(metadata)) return {};
  const out = {};
  for (const m of metadata) {
    if (!m || typeof m !== "object") continue;
    const name = m.name != null ? String(m.name) : null;
    if (!name) continue;
    out[name] = m.value ?? null;
  }
  return out;
}

/**
 * ----------------------------
 * LOCATION FILTERING
 * ----------------------------
 */
function normalizeText(s) {
  return String(s)
    .toLowerCase()
    .replace(/[().]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractLocationTokens(locationString) {
  const raw = String(locationString || "").trim();
  if (!raw) return [];
  const pieces = raw
    .split(LOCATION_SPLIT_REGEX)
    .map((p) => p.trim())
    .filter(Boolean);

  const tokens = new Set([raw, ...pieces]);
  // A city written as a web slug ("san-mateo") and a misspelt "United Sates" were kept out as not US (nightly location
  // audit 2026-12-23): their plain spelling goes along as one more token.
  for (const p of pieces) {
    if (/^[a-z]+(-[a-z]+)+$/.test(p)) tokens.add(p.replace(/-/g, " "));
    if (/\bunited\s+sates\b/i.test(p)) tokens.add(p.replace(/\bunited\s+sates\b/gi, "United States"));
  }
  return Array.from(tokens);
}

function extractStateCodes(tokens) {
  const found = new Set();
  for (const t of tokens || []) {
    const upper = String(t).toUpperCase();
    const matches = upper.match(/\b[A-Z]{2}\b/g) || [];
    for (const code of matches) {
      if (NORM.abbr.has(code)) found.add(code);
    }
  }
  return Array.from(found);
}

// A region tag in the title of a remote job: "Senior QA Engineer - Europe",
// "Backend Engineer (LATAM)", "Data Engineer | UK". Location just "Remote"
// passed as US; Storyblok's Europe role was applied to 6 times (2026-11-23).
function titleNamesNonUS(title) {
  const parts = String(title || "").split(/\s[-–—|:]\s|[()\[\],\/]/).slice(1).map((s) => s.trim()).filter(Boolean);
  return parts.some((p) => !US_SIGNAL_RE.test(p) && (NON_US_LOCATION_RE.test(p) || NON_US_REMOTE_RE.test(p) || FOREIGN_CITY_RE.test(p)));
}

/**
 * A job enters the feed only if it is in the US. On top of the board's own location rules: a location that names a
 * place abroad and no US city, state or US wording is abroad, whatever else it says ("IN - Jaipur" was India, not
 * Indiana: iCapital's Python Developer was applied to, 2026-12-10; "Toronto, ON, CA", "Berlin/Remote",
 * "India (Non-US based)", "London; Newcastle; Birmingham; Dublin"). The US places come from the Census, the same
 * as the resume's city.
 */
function jobMatchesLocationFilter(job) {
  const tokens = Array.isArray(job.locationTokens) ? job.locationTokens : [];
  const raw = String(tokens[0] || "");
  if (locationOnlyAbroad(raw, tokens.slice(1))) return false;
  if (jobMatchesLocationFilterBase(job)) return true;
  // A US town or state the Census knows, which the board's own rules missed ("Athens, Ohio", "Oregon", "Playa Vista;
  // Santa Monica", "Richardson" were dropped when no board country stood beside them, 2026-12-10).
  if (!raw) return false;
  // Not when the board's own rules read a place in it as abroad ("Tbilisi, Georgia").
  if (placesOf(raw).some(placeIsForeign)) return false;
  // "Delaware County" alone: a county named after a state is a US county, though not always in that state.
  const county = raw.match(/^\s*([A-Za-z][A-Za-z ]*?)\s+county\s*$/i);
  if (county && /state only/.test(chooseResumeLocation({ locationName: county[1] }).reason)) return true;
  const r = chooseResumeLocation({ locationName: raw });
  return !/default|description/.test(r.reason);
}

// ── Jobs kept out of the feed, counted by reason ────────────────────────────────────────────────────────────────
const DROP_KEY = { "abroad-location": "abroadLocation", "abroad-board": "abroadBoard", "abroad-description": "abroadDescription", "not-us-text": "notUs" };
/** Today's counts (Pacific day) in users/{uid}/syncState/drops: { days: { "2026-12-10": { abroadLocation: 3, … } } }. */
async function recordDrops(dbi, userId, counts, samples = []) {
  const inc = {};
  for (const [k, v] of Object.entries(counts || {})) if (v > 0) inc[k] = admin.firestore.FieldValue.increment(v);
  if (!Object.keys(inc).length && !samples.length) return;
  const day = new Date(Date.now() - 8 * 3600 * 1000).toISOString().slice(0, 10);
  const data = { updatedAt: admin.firestore.Timestamp.now() };
  if (Object.keys(inc).length) data.days = { [day]: inc };
  // The location strings kept out, each once a day (arrayUnion), for the nightly audit.
  if (samples.length) data.samples = { [day]: admin.firestore.FieldValue.arrayUnion(...samples) };
  await dbi.collection("users").doc(userId).collection("syncState").doc("drops").set(data, { merge: true });
}

/**
 * The nightly re-check: every saved job is read again with today's location rules (lib/jobPlace.cjs, without the
 * description, which was read when the job came in). A job that is no longer in the US is removed with its scores, so
 * a rule fixed today also clears the jobs that came in before it (27 jobs abroad sat in the feed until 2026-12-10).
 */
/** A fingerprint of the location rules: the functions and files that decide whether a job is in the US. */
function placeRulesHash() {
  const crypto = require("node:crypto");
  const h = crypto.createHash("sha256");
  for (const f of ["jobPlace.cjs", "resumeLocation.cjs", "eligibility.cjs", "usGeo.cjs"]) h.update(require("node:fs").readFileSync(require("node:path").join(__dirname, "lib", f)));
  for (const fn of [jobMatchesLocationFilter, jobMatchesLocationFilterBase, locationOnlyAbroad, placeIsForeign, placesOf, locationTokenMatches, titleNamesNonUS, extractLocationTokens]) h.update(String(fn));
  for (const re of [NON_US_LOCATION_RE, NON_US_REMOTE_RE, FOREIGN_CITY_RE, FOREIGN_REGION_RE, US_SIGNAL_RE, ANYWHERE_RE]) h.update(String(re));
  return h.digest("hex").slice(0, 16);
}

async function recheckJobPlaces(userId, { force = false } = {}) {
  // Every saved job passed these rules when it came in: read them all again (about 37,000 reads) only when the rules
  // have changed since the last re-check.
  const rulesRef = db.collection("users").doc(userId).collection("syncState").doc("placeRules");
  const hash = placeRulesHash();
  if (!force && (await rulesRef.get()).data()?.hash === hash) { logger.info(`recheckJobPlaces ${userId}: rules unchanged (${hash}); skipped`); return { seen: 0, removed: 0, why: {}, skipped: true }; }
  const col = db.collection("users").doc(userId).collection("jobs");
  const gone = [];
  const why = {};
  let last = null, seen = 0, closed = 0;
  for (;;) {
    let q = col.orderBy(admin.firestore.FieldPath.documentId()).select("locationName", "locationTokens", "title", "countries", "isRemote", "place").limit(1000);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    for (const d of snap.docs) {
      seen += 1;
      const j = d.data();
      if (!j.locationName && !(j.locationTokens || []).length) continue;
      const p = placeOfJob({ ...j, locationTokens: Array.isArray(j.locationTokens) && j.locationTokens.length ? j.locationTokens : extractLocationTokens(j.locationName || ""), fullDescription: null });
      if (!p.inUS) { gone.push(d.id); why[p.why] = (why[p.why] || 0) + 1; }
    }
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < 1000) break;
  }
  if (gone.length) {
    const users = await db.collection("users").listDocuments();
    for (let i = 0; i < gone.length; i += 400) {
      const b = db.batch();
      for (const id of gone.slice(i, i + 400)) {
        b.delete(col.doc(id));
        for (const u of users) b.delete(u.collection("jobScores").doc(id));
      }
      await b.commit();
    }
    // An application of a removed job that has not been sent is closed with it: the retry sweep reads the posting,
    // not the job's place, and would open its form again (Ruby Labs' list of 25 countries was opened four times,
    // 2026-12-29). One that was submitted stays as it is.
    const iso = new Date().toISOString();
    for (const id of gone) {
      for (const u of users) {
        const apps = await u.collection("applications").where("jobId", "==", id).get();
        for (const a of apps.docs) {
          if (["submitted", "dismissed"].includes(a.data().status)) continue;
          await a.ref.set({ status: "dismissed", dismissedAt: iso, dismissReason: "the job is outside the United States", updatedAt: iso }, { merge: true });
          closed += 1;
        }
      }
    }
    await recordDrops(db, userId, { purged: gone.length });
  }
  // Keep two weeks of daily counts.
  const ref = db.collection("users").doc(userId).collection("syncState").doc("drops");
  const dropsDoc = (await ref.get()).data() || {};
  const old = Object.keys(dropsDoc.days || {}).sort().slice(0, -14);
  const oldSamples = Object.keys(dropsDoc.samples || {}).sort().slice(0, -3);
  if (old.length || oldSamples.length) await ref.update(Object.fromEntries([...old.map((d) => [`days.${d}`, admin.firestore.FieldValue.delete()]), ...oldSamples.map((d) => [`samples.${d}`, admin.firestore.FieldValue.delete()])]));
  await rulesRef.set({ hash, at: admin.firestore.Timestamp.now(), seen, removed: gone.length });
  logger.info(`recheckJobPlaces ${userId}: ${seen} jobs read, ${gone.length} no longer in the US removed ${JSON.stringify(why)}, ${closed} unsent applications closed`);
  return { seen, removed: gone.length, why, closed };
}

/** Does this location name only places outside the US? Tokens added beside it from a US country code count as US. */
function locationOnlyAbroad(raw, extra = []) {
  if (extra.some((t) => US_SIGNAL_RE.test(String(t || "")))) return false;
  // "Non-US based" is not US wording; "New England" is not England.
  const text = String(raw || "").replace(NON_US_WORDING_RE, " ").replace(/\bnew england\b/gi, " ").replace(/[-–—_]+/g, " ");
  if (US_SIGNAL_RE.test(text) || SHORT_US_CITIES.test(text)) return false;
  // A name that is also a US town (Birmingham, Dublin) is not enough on its own.
  const { NON_US_STRONG_RE: STRONG, COUNTRY_RE } = require("./lib/resumeLocation.cjs");
  if (!(STRONG.test(text) || COUNTRY_RE.test(String(raw || "")) || NON_US_LOCATION_RE.test(text) || FOREIGN_CITY_RE.test(text) || FOREIGN_REGION_RE.test(text) || NON_US_REMOTE_RE.test(text))) return false;
  return /default/.test(chooseResumeLocation({ locationName: raw }).reason);
}

function jobMatchesLocationFilterBase(job) {
  const tokens = Array.isArray(job.locationTokens) ? job.locationTokens : [];
  if (tokens.length === 0) return false;
  if (job.title && titleNamesNonUS(job.title)) {
    const loc = String(tokens[0] || "").replace(/[-–—_]+/g, " ");
    if (!US_SIGNAL_RE.test(loc) && (ANYWHERE_RE.test(loc) || !loc.trim())) return false;
  }
  // Each place in the string is judged on its own ("Mountain View, California
  // | Munich" is still US). A place that names a foreign country, UK nation,
  // Canadian province or foreign city, with no US wording, can't be made US
  // by a US namesake inside it: "Cambridge, United Kingdom", "Naples, Italy",
  // "Birmingham, England", "Richmond, British Columbia, Canada", "Tbilisi,
  // Georgia" were all kept as US (2026-12-05). Two-letter codes in a foreign
  // place aren't states either: "Bengaluru, IN" and "IN-Bangalore-MSO" are
  // India, not Indiana.
  const full = String(tokens[0] || "").replace(/[-–—_]+/g, " ");
  const places = placesOf(tokens[0]);
  const foreignPlaces = places.filter(placeIsForeign);
  const foreign = foreignPlaces.length > 0 && !US_SIGNAL_RE.test(full);
  const foreignPieces = new Set();
  const usPieces = new Set();
  for (const place of places) {
    const pieces = [place, ...place.split(/\s*,\s*/)].map((x) => x.trim()).filter(Boolean);
    for (const x of pieces) (foreignPlaces.includes(place) ? foreignPieces : usPieces).add(x);
    if (foreignPlaces.includes(place)) continue;
    // "City, ST" with any state code, including ones left out of the loose
    // match because they're also words or other codes (OH, OR, ME, DE, HI…).
    const cityState = place.match(/,\s*([A-Z]{2})\s*(?:$|[,(:])/);
    if (cityState && ALL_STATE_CODES.has(cityState[1])) return true;
  }
  // A bare "Remote" piece of "-REMOTE, BULGARIA-" or "Remote, Poland" is
  // remote in that country, not in the US (Smartsheet, 2026-11-09).
  const opts = { codes: true, remote: !foreign };
  if (!foreignPlaces.length) return tokens.some((t) => locationTokenMatches(t, opts));
  // Only the US places count, and tokens added beside the string ("United
  // States" from a country code).
  if ([...usPieces].some((t) => locationTokenMatches(t, opts))) return true;
  return tokens.slice(1).some((t) => !foreignPieces.has(String(t).trim()) && !usPieces.has(String(t).trim()) && locationTokenMatches(t, opts));
}

// The places in a location string: "A; B | C / D" and "A or B", "US and Canada".
// "City / Region / Country" is one place: a bare code beside a foreign country is that country's region, not a US
// state ("Bogota D.C. / DC / Colombia; Mexico City / CDMX / Mexico": DC passed as Washington and Clara's three
// LATAM-only roles were applied to, nightly audit 2026-12-10).
function placesOf(raw) {
  return String(raw || "")
    .split(/[;|]+/)
    .flatMap((seg) => {
      const parts = seg.split(/\/+|\s+(?:or|and|&)\s+/i).map((p) => p.trim()).filter(Boolean);
      if (parts.length > 1 && parts.some((p) => /^[A-Z]{2,4}$/.test(p)) && parts.some((p) => !/^[A-Z]{2,4}$/.test(p) && placeIsForeign(p))) return [parts.join(", ")];
      return parts;
    })
    .filter(Boolean);
}

// UK nations and Canadian provinces (names and codes), and the cities of
// (New Brunswick alone is the New Jersey city, Rutgers and J&J: the province only beside Canada or a city of it.)
// Georgia the country, none of which NON_US_LOCATION_RE names.
const FOREIGN_REGION_RE = /\b(england|scotland|(?<!north )wales|northern ireland|great britain|britain|uk|u\.k\.|ontario|quebec|québec|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick(?=[^;|]*\b(?:canada|NB|moncton|fredericton|saint john)\b)|newfoundland|prince edward island|yukon|nunavut|northwest territories|tbilisi|batumi|kutaisi|rustavi)\b/i;
const GEORGIA_COUNTRY_RE = /\b(tbilisi|batumi|kutaisi|rustavi)\b/i;
const CANADA_CODE_RE = /,\s*(?:AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\s*(?:$|[,(])/;

// Every US state name, for "Town, State" ("Albuquerque, New Mexico",
// "Panama City, Florida"): a country word inside a US place isn't a country.
const US_STATE_NAMES = "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|district of columbia|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming";
const US_STATE_NAME_RE = new RegExp(`^(?:${US_STATE_NAMES})$`, "i");
// Any state name inside the place, but Georgia (also a country).
const US_STATE_WORD_RE = new RegExp(`\\b(?:${US_STATE_NAMES.replace("georgia|", "")})\\b`, "i");

/** Does this one place name somewhere outside the US (and nothing US)? */
const SHORT_US_CITIES = /(?:^|,\s*)(?:SF|NYC)\s*(?:,|$)/;
function placeIsForeign(place) {
  // "New England" is not England.
  const text = String(place || "").replace(/\bnew england\b/gi, "New_Eng").replace(/[-–—_]+/g, " ");
  if (US_SIGNAL_RE.test(text)) return false;
  // Store numbers and ZIP codes aside: "West Des Moines, IA (10178)", "North Wales,PA 19454-1833".
  // A street after the state ("Melbourne, FL: N Wickham Rd/Business Ctr Blvd") was kept out as abroad, and a province
  // before Canada's code ("Blainville, QC, CA") kept in as California (nightly location audit 2026-12-18).
  if (/,\s*(?:AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\s*,\s*CA\s*$/.test(String(place))) return true;
  const clean = String(place).replace(/(,\s*[A-Z]{2})\s*:.*$/, "$1").replace(/\([^)]*\)/g, " ").replace(/\b\d{5}(?:-\d{4})?\b/g, " ").replace(/\s+/g, " ").trim();
  // A comma list with a US "Town, ST" in it and foreign cities after: "Mountain View, CA, NYC, NY, London, Zurich" was
  // kept out as abroad (nightly location audit 2026-12-15). Only with a later piece, so "Bengaluru, IN" keeps its rule.
  {
    const pieces = clean.split(/\s*,\s*/);
    // "SEA, SF, NY, Toronto": US cities by their short names (nightly location audit 2026-12-18).
    if (SHORT_US_CITIES.test(clean)) return false;
    for (let i = 0; i + 2 < pieces.length; i++) {
      const town = pieces[i], code = pieces[i + 1];
      if (!/^[A-Z]{2}$/.test(code) || !ALL_STATE_CODES.has(code) || FOREIGN_CITY_RE.test(town)) continue;
      try { if (require("./lib/usGeo.cjs").place(town, code)) return false; } catch { /* no data */ }
    }
  }
  // "Town, ST", "Town ST": a US town, even one named after a country or a
  // foreign city ("Lebanon, NH", "Peru, IN", "Panama City FL", "Vienna,
  // VA"). Not when the code is also the country code of the foreign city
  // before it ("Bengaluru, IN", "Tel Aviv, IL", "Munich, DE").
  const last = clean.split(",").pop().trim();
  const tail = (/^[A-Z.]{2,4}$/.test(last) ? last : (clean.match(/\s([A-Z]{2})$/) || [])[1] || "").replace(/\./g, "");
  // A town the Census knows in that state is a US town ("Warsaw, IN", "Peru, IN").
  // Not when anything else in it is abroad ("CA-Ontario-Toronto": Ontario, CA is a town, Toronto is not).
  const townOf = (code, town) => {
    const t = String(town || "").trim();
    const rest = text.replace(new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"), " ");
    const { NON_US_STRONG_RE: STRONG } = require("./lib/resumeLocation.cjs");
    if (STRONG.test(rest) || FOREIGN_REGION_RE.test(rest) || FOREIGN_CITY_RE.test(rest) || NON_US_LOCATION_RE.test(rest)) return false;
    try { return !!require("./lib/usGeo.cjs").place(t, code); } catch { return false; }
  };
  if (tail && ALL_STATE_CODES.has(tail)) return COUNTRY_CODE_TOO.test(tail) && FOREIGN_CITY_RE.test(text) && !townOf(tail, clean.replace(/[,\s]+[A-Z.]{2,4}$/, "").split(",").pop());
  // "ST - Town" ("PA - North Wales", "IN-Bangalore-MSO", "CA-Ontario-Toronto").
  const head = (clean.match(/^([A-Z]{2})\s*-/) || [])[1];
  if (head && ALL_STATE_CODES.has(head)) return COUNTRY_CODE_TOO.test(head) && (FOREIGN_CITY_RE.test(text) || FOREIGN_REGION_RE.test(text) || NON_US_LOCATION_RE.test(text)) && !townOf(head, clean.replace(/^[A-Z]{2}\s*-\s*/, "").split(/[-,]/)[0]);
  // "Town, State", or a state named in it ("Florida Tech Main Campus
  // Melbourne", "New Mexico-Remote"), unless it's Georgia the country
  // ("Tbilisi, Georgia").
  if (US_STATE_NAME_RE.test(last) || US_STATE_WORD_RE.test(text)) return GEORGIA_COUNTRY_RE.test(text);
  return NON_US_LOCATION_RE.test(text) || FOREIGN_CITY_RE.test(text) || FOREIGN_REGION_RE.test(text) || CANADA_CODE_RE.test(clean);
}
// US state codes that are also country codes: India, Germany, Canada, Argentina, Colombia, Indonesia, Israel, Panama.
const COUNTRY_CODE_TOO = /^(?:IN|DE|CA|AR|CO|ID|IL|PA)$/;

function locationTokenMatches(token, { codes = true, remote = true } = {}) {
  const raw = String(token || "");
  if (!raw) return false;
  const n = normalizeText(raw);

  if (remote && NORM.remote.has(n)) return true;

  // Substrings on purpose ("Charlottesville" counts); a foreign place
  // ("Lincolnshire, UK") never gets here (jobMatchesLocationFilter).
  for (const city of NORM.cities) {
    if (n.includes(city)) return true;
  }

  for (const st of NORM.states) {
    if (n.includes(st)) return true;
  }

  const abbrMatches = codes ? raw.toUpperCase().match(/\b[A-Z]{2}\b/g) || [] : [];
  for (const abbr of abbrMatches) {
    if (NORM.abbr.has(abbr)) return true;
  }

  // Free-form US and remote wording ("Remote - US", "U.S. (Remote)", "United
  // States of America", "North America", "Remote"): these were dropped because
  // only exact phrases matched. A named non-US place still wins for plain
  // remote ("Remote - Canada"), but not over an explicit US ("US or Canada").
  const text = raw.replace(/[-–—_]+/g, " ");
  if (US_SIGNAL_RE.test(text)) return true;
  if (remote && ANYWHERE_RE.test(text) && !NON_US_LOCATION_RE.test(text) && !NON_US_REMOTE_RE.test(text)) return true;

  return false;
}

// "U.S." with its dots is a pattern of its own: after the last dot no word boundary follows, so "U.S. Remote", "Remote
// (U.S.)" and "Various U.S. Locations" were not US wording, and Delinea's "U.S. Remote; Home Office (Canada)" was kept
// out as abroad (nightly location audit 2026-12-13).
const US_SIGNAL_RE = /\b(united states|usa|us|north america|nationwide|new england)\b|\bu\.\s?s\.(\s?a\.?)?/i;
// "Non-US based", "Non-U.S." is not US wording.
const NON_US_WORDING_RE = /\bnon[-\s]?(?:us\b|u\.s\.)/gi;
const ANYWHERE_RE = /\b(remote|anywhere|worldwide|global|distributed|work from home|wfh|americas)\b/i;
// Big foreign job hubs with no common US namesake (so not London, Paris,
// Dublin, Berlin, Vancouver, Toronto — "Vancouver, WA" is a US job).
const FOREIGN_CITY_RE = /\b(bangalore|bengaluru|hyderabad|pune|chennai|mumbai|new delhi|delhi|gurgaon|gurugram|noida|kolkata|ahmedabad|tel aviv|warsaw|krakow|kraków|wroclaw|prague|lisbon|madrid|barcelona|zurich|zürich|geneva|stockholm|copenhagen|oslo|helsinki|brussels|vienna|budapest|bucharest|istanbul|dubai|abu dhabi|riyadh|cairo|lagos|nairobi|tokyo|osaka|seoul|singapore|sydney|melbourne|brisbane|auckland|s[aã]o paulo|buenos aires|bogot[aá]|medell[ií]n|mexico city|guadalajara|manila|jakarta|kuala lumpur|bangkok|ho chi minh|hanoi|taipei|shanghai|beijing|shenzhen|hong kong|munich|m[uü]nchen|hamburg|frankfurt|darmstadt|amsterdam|rotterdam|edinburgh|manchester|montreal|montréal|calgary|ottawa)\b/i;

// More non-US places, only for remote-style locations ("Remote - Germany").
// Not merged into NON_US_LOCATION_RE: some share names with US towns (Dublin, OH).
const NON_US_REMOTE_RE = /\b(germany|deutschland|uk|u\.k\.|england|scotland|wales|britain|hong kong|(latin|south|central) america|london|berlin|munich|hamburg|paris|dublin|amsterdam|toronto|vancouver|montreal|ottawa|calgary|sydney|melbourne|tokyo|seoul|bangalore|bengaluru|hyderabad|pune|chennai|mumbai|delhi|gurgaon|gurugram|noida|tel aviv|warsaw|krakow|prague|lisbon|madrid|barcelona|zurich|stockholm|copenhagen|oslo|helsinki|brussels|vienna|budapest|bucharest|istanbul|dubai|abu dhabi|cairo|lagos|nairobi|s[aã]o paulo|buenos aires|bogot[aá]|mexico city|manila|jakarta|kuala lumpur|bangkok|taipei|shanghai|beijing|shenzhen|canadian|british|czechia)\b/i;

/**
 * ----------------------------
 * TIME + IDS + TTL
 * ----------------------------
 */
function toTimestampOrNull(isoOrDateString) {
  if (!isoOrDateString) return null;
  try {
    const d = new Date(isoOrDateString);
    if (Number.isNaN(d.getTime())) return null;
    return admin.firestore.Timestamp.fromDate(d);
  } catch {
    return null;
  }
}

function addDaysTs(ts, days) {
  const d = ts.toDate ? ts.toDate() : new Date();
  return admin.firestore.Timestamp.fromDate(new Date(d.getTime() + days * 24 * 60 * 60 * 1000));
}

function makeJobDocId({ source, companyKey, externalId }) {
  const base = `${String(source)}|${String(companyKey)}|${String(externalId)}`;
  return sanitizeId(base);
}

function sanitizeId(s) {
  const clean = s
    .toLowerCase()
    .replace(/https?:\/\//g, "")
    .replace(/[^\w|.-]+/g, "_")
    .replace(/\|+/g, "|")
    .slice(0, 150);

  const checksum = simpleChecksum(s);
  return `${clean}_${checksum}`;
}

function simpleChecksum(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h.toString(16);
}

/**
 * =====================================================================================
 * 🤖 AI JOB RELEVANCE SCORING
 * =====================================================================================
 *
 * After each sync, scores newly written jobs against the user's saved resume profile.
 * Only { relevanceScore, scoreReason, scoredAt } is written back — JD is never persisted.
 */

/**
 * Strip HTML tags from a string cleanly.
 */
// Stored descriptions keep the whole posting: sponsorship and citizenship
// statements usually sit at the end (the visa check reads them). The AI
// prompt takes the first 6,000 characters (lib/jobFit.cjs).
const DESCRIPTION_MAX_CHARS = 12000;

function stripHtml(html) {
  if (!html) return "";
  return String(html)
    .replace(/<\/?(p|li|h[1-6]|br|div|ul|ol)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&#43;/g, "+").replace(/&[a-z]+;/gi, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
    .slice(0, DESCRIPTION_MAX_CHARS);
}

/**
 * Fetch a job description from the ATS-specific endpoint.
 * Returns plain text or null on failure.
 */
async function fetchJobDescription(source, externalId, feedUrl, descriptionHint, jobUrl = null) {
  try {
    // Ashby: description already captured from feed listing
    if (source === "ashbyhq" && descriptionHint) {
      return descriptionHint.slice(0, DESCRIPTION_MAX_CHARS);
    }

    if (source === "greenhouse") {
      // Try API feed URL: https://boards-api.greenhouse.io/v1/boards/{slug}/jobs
      let slug = null;
      const apiMatch = feedUrl.match(/boards-api\.greenhouse\.io\/v1\/boards\/([^/?#]+)/i);
      if (apiMatch) slug = apiMatch[1];

      // Fallback: jobUrl format: https://boards.greenhouse.io/{slug}/jobs/{id}
      if (!slug) {
        const jobMatch = feedUrl.match(/boards\.greenhouse\.io\/([^/?#]+)\/jobs/i);
        if (jobMatch) slug = jobMatch[1];
      }

      if (!slug || !externalId) return null;

      // Greenhouse IDs in normalized feed look like "7743800_5ca2b88". API only accepts "7743800"
      const realId = String(externalId).split("_")[0];

      const url = `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${realId}`;
      const json = await fetchJson(url);
      const raw = json?.content || json?.description || "";
      return stripHtml(raw);
    }

    if (source === "eightfold") {
      if (!externalId) return null;

      // ── Netflix: has its own backend separate from standard Eightfold ──
      // Feed URL: https://explore.jobs.netflix.net/api/apply/v2/jobs?...
      // Detail:   https://explore.jobs.netflix.net/api/apply/v2/jobs/<id>?domain=netflix.com
      if (feedUrl.includes("netflix")) {
        const url = `https://explore.jobs.netflix.net/api/apply/v2/jobs/${externalId}?domain=netflix.com`;
        const json = await fetchJson(url);
        const raw = json?.job_description || "";
        return raw ? stripHtml(raw) : null;
      }

      // ── Standard Eightfold companies (BNY Mellon, Microsoft, Morgan Stanley, Nvidia, etc.) ──
      // Every Eightfold feed URL already contains ?domain=<company>.com — extract it directly.
      // This means ANY new Eightfold company added to feeds will work without code changes.
      let apiBase = "";
      let domain = "";
      try {
        const u = new URL(feedUrl);
        apiBase = `${u.protocol}//${u.hostname}`;

        // Best source: the domain= param already embedded in the feed URL
        // e.g. https://bnymellon.eightfold.ai/api/pcsx/search?domain=bnymellon.com → "bnymellon.com"
        domain = u.searchParams.get("domain") ||
          // Fallback: strip .eightfold.ai suffix
          u.hostname.replace(/\.eightfold\.ai$/, ".com");
      } catch (_) {
        return null;
      }

      if (!apiBase || !domain) return null;

      // pcsx/position_details is the canonical detail endpoint for all Eightfold companies
      const url = `${apiBase}/api/pcsx/position_details?position_id=${externalId}&domain=${domain}&hl=en`;
      const json = await fetchJson(url);
      const raw = json?.data?.jobDescription || "";
      return raw ? stripHtml(raw) : null;
    }

    if (source === "workday") {
      // Only reached when the detail fetch failed during sync.
      const parsed = parseWorkdayFeedUrl(feedUrl);
      if (!parsed) return null;
      // The job's own URL names the exact posting (/job/<location>/<title>_<req>).
      const jobPath = (() => {
        try {
          const p = new URL(String(jobUrl || "")).pathname;
          return p.includes("/job/") ? p.slice(p.indexOf("/job/")) : null;
        } catch {
          return null;
        }
      })();
      if (jobPath) {
        const d = await workdayFetchJson(`${parsed.apiBase}${jobPath}`);
        const raw = d?.jobPostingInfo?.jobDescription || "";
        return raw ? stripHtml(raw) : null;
      }
      // Otherwise search by req ID. Some sites list the location first, so a
      // stored "ID" can be a place name, which would match another posting.
      if (!externalId || !/\d/.test(String(externalId))) return null;
      const list = await workdayFetchJson(`${parsed.apiBase}/jobs`, {
        method: "POST",
        body: { appliedFacets: {}, limit: WORKDAY_PAGE_SIZE, offset: 0, searchText: String(externalId) },
      });
      const hit = (list?.jobPostings || []).find((row) => workdayReqIdFromRow(row) === String(externalId));
      if (!hit?.externalPath) return null;
      const d = await workdayFetchJson(`${parsed.apiBase}${hit.externalPath}`);
      const raw = d?.jobPostingInfo?.jobDescription || "";
      return raw ? stripHtml(raw) : null;
    }

    if (BOARD_SOURCES.has(source)) return await fetchBoardDescription(source, externalId, feedUrl);

    if (source === "oracle") {
      // Only reached when the detail fetch failed during sync.
      const parsed = parseOracleFeedUrl(feedUrl);
      if (!parsed || !externalId) return null;
      const d = await oracleFetchJson(oracleDetailUrl(parsed, externalId));
      const it = Array.isArray(d?.items) ? d.items[0] : null;
      const html = [it?.ExternalDescriptionStr, it?.ExternalResponsibilitiesStr, it?.ExternalQualificationsStr]
        .filter(Boolean).join("\n");
      return html ? stripHtml(html) : null;
    }

    return null;
  } catch (err) {
    logger.warn(`fetchJobDescription failed source=${source} externalId=${externalId}: ${err?.message}`);
    return null;
  }
}

/**
 * Score jobs for one user with the requirement-coverage assessment
 * (functions/lib/jobFit.cjs). Writes:
 *   - users/{userId}/jobScores/{jobId}: { score, reason, fit } (+ the myJobScores rollup)
 *   - admin only, legacy: relevanceScore / scoreReason / scoreVersion / scoreProfileStamp on the job doc
 *
 * `jobs` items: { jobDocId, source, externalId, feedUrl, jobUrl, fullDescription? }.
 * Stops starting new jobs after `deadlineMs`; those stay unscored and are
 * picked up by rescoreBacklog on a later run. Returns the number scored.
 */
// screenOnly: re-run only the free screens (job type, eligibility, too senior)
// and write nothing for jobs that pass them, so existing AI scores survive.
// dryRun: compute but write nothing; results go to `collect` when given.
async function scoreNewJobsForUser(userId, newJobs, { deadlineMs = Infinity, force = false, failedIds = null, listedIds = null, screen = true, ignorePause = false, screenOnly = false, dryRun = false, collect = null } = {}) {
  if (!newJobs || newJobs.length === 0) return 0;
  const isAdmin = userId === ADMIN_UID;
  // Global pause: rule scores only, nothing goes to the AI (see aiScoringPaused).
  const aiPaused = !ignorePause && await aiScoringPaused();

  // Permission gate — non-admin users must have aiAccess === true on their user doc.
  let userData = {};
  try {
    userData = (await db.collection("users").doc(userId).get()).data() || {};
  } catch (err) {
    logger.warn(`scoreNewJobsForUser: could not read user doc for userId=${userId}: ${err?.message}`);
  }
  const needsVisa = needsSponsorship(userData);
  // Citizenship, U.S.-person status and sponsorship need: which posting flags rule a job out for this user.
  const standing = standingOf(userData);
  const limited = restricted(standing);
  // aiJobScoring === false on the user doc: this user's jobs get the free rule
  // score as final and never the AI assessment. Their other AI features
  // (tailored resume, assistant) are unaffected.
  const aiOffForUser = userData.aiJobScoring === false;
  if (!isAdmin) {
    try {
      const userDoc = { exists: Object.keys(userData).length > 0, data: () => userData };
      if (!userDoc.exists || userDoc.data()?.aiAccess !== true) {
        logger.info(`scoreNewJobsForUser: aiAccess not granted for userId=${userId}, skipping`);
        return 0;
      }
    } catch (err) {
      logger.warn(`scoreNewJobsForUser: could not read user doc for userId=${userId}: ${err?.message}`);
      return 0;
    }
  }

  // User's AI scoring toggle and job types — users/{uid}/settings/preferences
  let prefs = {};
  try {
    const settingsSnap = await db.collection("users").doc(userId).collection("settings").doc("preferences").get();
    prefs = settingsSnap.exists ? settingsSnap.data() || {} : {};
    if (prefs.aiScoringEnabled === false) {
      logger.info(`scoreNewJobsForUser: AI scoring disabled for userId=${userId}, skipping`);
      return 0;
    }
  } catch (err) {
    logger.warn(`scoreNewJobsForUser: could not read settings for userId=${userId}: ${err?.message}`);
  }

  let profile;
  try {
    const resumeSnap = await db.collection("users").doc(userId).collection("resume").doc("profile").get();
    if (!resumeSnap.exists) {
      logger.info(`scoreNewJobsForUser: no resume for userId=${userId}, skipping`);
      return 0;
    }
    profile = resumeSnap.data();
  } catch (err) {
    logger.warn(`scoreNewJobsForUser: failed to load resume for userId=${userId}: ${err?.message}`);
    return 0;
  }
  const profileText = buildProfileText(profile);
  const profileStamp = profileStampOf(profile);
  const candidateYears = candidateYearsOf(profile);
  const softwareCandidate = isSoftwareCandidate(profile);
  const candidateTitles = recentTitlesOf(profile);
  const targets = jobTypesFor(profile, prefs);
  // Skips and rule scores depend on the job types and on whether the user needs
  // visa sponsorship; changing either redoes them (free).
  const tk = targetsKey(targets) + (needsVisa ? "|visa" : "");
  if (profileText.length < 80) {
    logger.info(`scoreNewJobsForUser: resume has no content for userId=${userId}, skipping`);
    return 0;
  }

  // Jobs always live under the admin user (shared corpus).
  const sharedJobsCol = db.collection("users").doc(ADMIN_UID).collection("jobs");
  const userScoresCol = db.collection("users").doc(userId).collection("jobScores");

  const uniqueJobs = [...new Map(newJobs.map((j) => [j.jobDocId, j])).values()];
  const CHUNK = 300;
  const readAll = async (refs) => {
    const out = [];
    for (let i = 0; i < refs.length; i += CHUNK) out.push(...(await db.getAll(...refs.slice(i, i + CHUNK))));
    return out;
  };
  const jobSnaps = await readAll(uniqueJobs.map((j) => sharedJobsCol.doc(j.jobDocId)));
  const scoreSnaps = await readAll(uniqueJobs.map((j) => userScoresCol.doc(j.jobDocId)));

  // Skip jobs already assessed with this method against this version of the profile.
  let todo = [];
  uniqueJobs.forEach((job, i) => {
    const jobData = jobSnaps[i].exists ? jobSnaps[i].data() : null;
    if (!jobData) return;
    const fit = scoreSnaps[i].exists ? scoreSnaps[i].data()?.fit : null;
    // Current: an AI assessment for this resume (type skips: same job types),
    // or a final rule score (below the AI cutoff, same resume and job types).
    if (!force && fit && fit.profileStamp === profileStamp) {
      if (fit.version === FIT_VERSION && (!fit.screened || fit.targetsKey === tk)) return;
      if (fit.version === RULE_FIT_VERSION && fit.targetsKey === tk && !fit.aiPending) return;
    }
    todo.push({ ...job, title: jobData.title || "", companyKey: jobData.companyKey || "", fullDescription: job.fullDescription || jobData.fullDescription || null, el: Array.isArray(jobData.el) ? jobData.el : null, aiText: jdExtract.aiJobText(jobData), existingFit: fit || null });
  });
  if (todo.length === 0) return 0;
  // When each job first got a score for this user (kept as fit.firstScoredAt).
  const firstScored = new Map(todo.map((j) => [j.jobDocId, j.existingFit?.firstScoredAt || j.existingFit?.scoredAt || null]));
  logger.info(`scoreNewJobsForUser: ${todo.length} to score for userId=${userId}${aiOffForUser ? " (AI scoring off for this user: rule scores only)" : aiPaused ? " (AI paused: rule scores only)" : ""}`);

  const scorer = aiPaused || aiOffForUser ? null : requireScorer();
  const limiter = pLimit(SCORING_CONCURRENCY);
  const scoredAt = admin.firestore.Timestamp.now();
  const results = []; // { jobId, score, reason, fit }
  let skippedForTime = 0;

  // Job types: jobs are shared, so each title is sorted once, in code, for
  // free (jobFamilies.cjs). Only jobs of a type this user targets — or whose
  // type can't be told — get the AI assessment. A small audit sample of the
  // skipped ones is assessed anyway to measure what the filter misses.
  let toAssess = todo;
  const audits = new Set();
  // Not eligible (needs sponsorship; the job requires US citizenship or a
  // clearance, or won't sponsor): recorded and hidden, never scored.
  const blockedFit = (job, why) => ({ ...screenedFit({ families: [], why: "eligibility" }), blocked: why, reason: why, capNote: why, profileStamp, targetsKey: tk, scoredAt });
  // Flags stored on the job come from the patterns of the day it was fetched;
  // an empty list is re-read from the description with today's patterns and
  // written back, so a clearance line the old patterns missed still rules
  // the job out for everyone who needs sponsorship.
  const eligibilityBlock = (job, description) => {
    if (!limited) return null;
    let flags = Array.isArray(job.el) && job.el.length ? job.el : null;
    if (!flags && description) {
      // The title counts too: "Software Engineer - Reliability (US Citizen)".
      flags = eligibilityOf(`${job.title || ""}. ${description}`).flags;
      if (flags.length && job.jobDocId) {
        job.el = flags;
        db.collection("users").doc(ADMIN_UID).collection("jobs").doc(job.jobDocId).set({ el: flags }, { merge: true }).catch(() => {});
      }
    }
    return blockedReason(flags || [], standing);
  };
  if (limited) {
    todo = todo.filter((job) => {
      const why = eligibilityBlock(job, job.fullDescription);
      if (!why) return true;
      const fit = blockedFit(job, why);
      results.push({ jobId: job.jobDocId, score: 0, reason: why, fit });
      return false;
    });
  }

  if (screen) {
    toAssess = [];
    for (const job of todo) {
      const gate = shouldAssess(job.title, targets, job.fullDescription);
      job.families = gate.families;
      job.gateWhy = gate.why;
      if (gate.assess) { toAssess.push(job); continue; }
      if (auditPick(userId, job.jobDocId)) { audits.add(job.jobDocId); toAssess.push(job); continue; }
      const fit = { ...screenedFit(gate), profileStamp, targetsKey: tk, scoredAt };
      results.push({ jobId: job.jobDocId, score: fit.score, reason: fit.reason, fit });
    }
    if (results.length) logger.info(`job types userId=${userId}: ${results.length} of ${todo.length} skipped (targets ${tk}); ${audits.size} audited`);
  }

  // The same posting listed in several cities is assessed once.
  const primaryBySig = new Map();
  const duplicates = []; // [job, primary]
  toAssess = toAssess.filter((job) => {
    job.sig = jobSignature(job);
    if (!job.sig) return true;
    const primary = primaryBySig.get(job.sig);
    if (primary) { duplicates.push([job, primary]); return false; }
    primaryBySig.set(job.sig, job);
    return true;
  });
  const priorFitFor = async (sig) => {
    if (!sig) return null;
    // By the score's top-level `sig` (lib/userJobScores.cjs writes it beside fit.sig; it has an index, migration
    // 005). Asked by fit.sig it read every score row of the account, about 50,000, before each AI call. Scores
    // written before 2026-12-29 have no top-level sig: for the five days they live, a posting put up again
    // under a new id is assessed once more.
    const snap = await userScoresCol.where("sig", "==", sig).where("fit.profileStamp", "==", profileStamp).limit(1).get();
    const prior = snap.empty ? null : snap.docs[0].data()?.fit;
    return prior && !prior.screened && prior.version === FIT_VERSION && (prior.prompt || 1) === PROMPT_VERSION ? prior : null;
  };
  const auditMisses = [];
  const mine = profileSkills(profile);
  let ruleOnly = 0;
  // A rule result to store: final below the cutoff, else waiting for the AI.
  // The job already has this rule score and is still waiting for the AI:
  // nothing to write (avoids rewriting the same doc every run while the AI is down).
  const alreadyWaiting = (job) => {
    const f = job.existingFit;
    return f && f.version === RULE_FIT_VERSION && f.profileStamp === profileStamp && f.targetsKey === tk && f.aiPending;
  };
  const ruleResult = (job, rule, aiPending) => ({
    jobId: job.jobDocId, score: rule.score, reason: rule.reason,
    fit: { ...rule, version: RULE_FIT_VERSION, profileStamp, targetsKey: tk, scoredAt, sig: job.sig || null, ...(aiPending ? { aiPending: true } : {}) },
  });
  // An audit sample is a job the type gate rejected, scored anyway to measure
  // what the gate misses. Unless it scores well it stays hidden, as the gate
  // decided; the score it got is kept for the audit.
  const auditHidden = (job, score) => {
    const fit = { ...screenedFit({ families: job.families || [], why: "type" }), profileStamp, targetsKey: tk, scoredAt, audit: true, auditScore: score };
    return { jobId: job.jobDocId, score: 0, reason: fit.reason, fit };
  };
  // A job let in on description evidence only (no title of a targeted type)
  // that then scores poorly is not the user's kind of job: hidden, not shown
  // as a weak match. The score it got is kept for the record.
  // A title another field claims ("Cloud Hosting Finance Analyst") has to score
  // well to stay; a title that says nothing just has to look plausible.
  const weakMin = (job) => ((job.families || []).length ? 60 : 40);
  const weakEvidence = (job) => !["type", "tech-title"].includes(job.gateWhy || "type");
  const weakHidden = (job, score) => {
    const fit = { ...screenedFit({ families: [], why: "type" }), profileStamp, targetsKey: tk, scoredAt, weakEvidence: true, evidenceScore: score };
    return { jobId: job.jobDocId, score: 0, reason: fit.reason, fit };
  };

  // Out of AI credits (Anthropic, or OpenAI as the fallback): stop calling it at the first such error; jobs keep
  // their rule score, flagged for the AI once credits return.
  let outOfCredits = false;
  const aiFailed = []; // jobs the AI could not assess through their own fault
  await Promise.all(toAssess.map((job) => limiter(async () => {
    if (Date.now() > deadlineMs) { skippedForTime++; return; }
    try {
      let description = job.fullDescription;
      if (!description) {
        description = await fetchJobDescription(job.source, job.externalId, job.feedUrl, null, job.jobUrl);
        if (!description && job.jobUrl) {
          try {
            const jinaReq = await fetch(`https://r.jina.ai/${job.jobUrl}`);
            if (jinaReq.ok) {
              const jinaText = await jinaReq.text();
              if (jinaText.length > 50) description = stripHtml(jinaText);
            }
          } catch (e) {
            logger.warn(`Jina reader fallback failed for ${job.jobUrl}: ${e?.message || e}`);
          }
        }
      }
      if (!description || description.length < 50) {
        // A job with neither a readable title nor a description can't be judged: hidden, not shown unscored.
        if (!(job.families || []).length) { results.push({ jobId: job.jobDocId, score: 0, reason: NO_DESCRIPTION, fit: { ...screenedFit({ families: [], why: "type" }), reason: NO_DESCRIPTION, capNote: NO_DESCRIPTION, profileStamp, targetsKey: tk, scoredAt, noDescription: true } }); return; }
        results.push({ jobId: job.jobDocId, score: -1, reason: NO_DESCRIPTION });
        return;
      }

      if (!job.sig) job.sig = jobSignature({ ...job, fullDescription: description });
      if (!job.fullDescription && limited) {
        // Description fetched just now: check eligibility before scoring.
        const why = eligibilityBlock({ ...job, el: null }, description);
        if (why) { results.push({ jobId: job.jobDocId, score: 0, reason: why, fit: blockedFit(job, why) }); return; }
      }
      // Free first: the rule score. The AI only sees jobs that might be good
      // matches — unless this is a forced rescore or an audit sample.
      const rule = ruleAssessJob({ profile, jobTitle: job.title, description, targets, mine });
      if (screenOnly) {
        if (rule.screened) results.push(ruleResult(job, rule, false));
        else if (audits.has(job.jobDocId) && rule.score < 40) results.push(auditHidden(job, rule.score));
        else if (weakEvidence(job) && rule.score < weakMin(job)) results.push(weakHidden(job, rule.score));
        return;
      }
      // Screened by the rules (too senior for the candidate): final, even on a forced rescore.
      const wantsAi = !aiOffForUser && !rule.screened && (force || audits.has(job.jobDocId) || rule.aiWorthy);
      if (!wantsAi) { ruleOnly++; results.push(weakEvidence(job) && rule.score < weakMin(job) ? weakHidden(job, rule.score) : ruleResult(job, rule, false)); return; }
      // AI unavailable (paused, or out of credits): keep the rule score, flagged for the AI later.
      if (outOfCredits || aiPaused) {
        if (audits.has(job.jobDocId) && rule.score < 40) results.push(auditHidden(job, rule.score));
        else if (weakEvidence(job) && rule.score < weakMin(job)) results.push(weakHidden(job, rule.score));
        else if (alreadyWaiting(job)) skippedForTime++;
        else results.push(ruleResult(job, rule, true));
        return;
      }

      let fit = await priorFitFor(job.sig).catch(() => null); // scored before under another id
      // The job's own fault (an answer that would not parse, a request the API
      // refused), not an outage: counted toward giving up on it. A long
      // description whose answer overflowed was assessed 4 times per run,
      // every run, until it expired (review, 2026-12-05).
      let jobFault = false;
      for (let attempt = 1; attempt <= 4 && !fit; attempt++) {
        try {
          fit = await aiGate(() => assessJobFit({ client: scorer.client, model: scorer.model, profileText, candidateYears, softwareCandidate, candidateTitles, jobTitle: job.title, jobDescription: description, jobJd: job.aiText || null, log: (m) => logger.warn(`${m} [${job.jobDocId}]`) }));
          if (!fit) {
            jobFault = true;
            // An unparsable answer comes back the same way: two tries, not four.
            if (attempt >= 2) break;
            await new Promise((r) => setTimeout(r, 800));
          }
        } catch (err) {
          if (isOutOfCredits(err)) { outOfCredits = true; jobFault = false; break; }
          const retryable = err?.status === 429 || err?.status >= 500 || /rate|timeout|timed out|connection/i.test(err?.message || "");
          if (!retryable) jobFault = true;
          if (!retryable || attempt === 4 || Date.now() > deadlineMs) {
            logger.warn(`assessJobFit failed for ${job.jobDocId}: ${err?.message?.slice(0, 120)}`);
            break;
          }
          await new Promise((r) => setTimeout(r, 4000 * attempt));
        }
      }
      if (!fit) {
        // AI unavailable (no credits, errors): show the rule score meanwhile.
        if (jobFault) aiFailed.push(job.jobDocId);
        if (alreadyWaiting(job)) skippedForTime++; else results.push(ruleResult(job, rule, true));
        return;
      }
      const stored = { ...fit, profileStamp, scoredAt, sig: job.sig || null, rule: { score: rule.score, version: RULE_VERSION }, ...(audits.has(job.jobDocId) ? { audit: true, families: job.families || [] } : {}) };
      if (audits.has(job.jobDocId) && fit.score < 40) results.push(auditHidden(job, fit.score));
      else if (weakEvidence(job) && fit.score < weakMin(job)) results.push(weakHidden(job, fit.score));
      else results.push({ jobId: job.jobDocId, score: fit.score, reason: fit.reason, fit: stored });
      if (audits.has(job.jobDocId) && fit.score >= 40) auditMisses.push({ jobId: job.jobDocId, title: job.title, score: fit.score, families: job.families || [] });
      logger.info(`Scored ${job.jobDocId} for ${userId}: ${fit.score} (coverage ${fit.coverage}, ${fit.roleFit}/${fit.seniorityFit}) — ${fit.reason}`);
    } catch (err) {
      if (isOutOfCredits(err)) { outOfCredits = true; skippedForTime++; return; }
      logger.warn(`scoreNewJobsForUser: error scoring ${job.jobDocId}: ${err?.message}`);
      aiFailed.push(job.jobDocId);
      results.push({ jobId: job.jobDocId, score: -1, reason: "Scoring failed; will retry." });
    }
  })));
  if (outOfCredits) {
    logger.error(`scoreNewJobsForUser: the AI account is out of credits; jobs keep their rule score for now (userId=${userId})`);
    await db.collection("users").doc(userId).collection("settings").doc("scoring")
      .set({ aiOutOfCreditsAt: admin.firestore.Timestamp.now() }, { merge: true }).catch(() => {});
  }
  if (ruleOnly) logger.info(`hybrid userId=${userId}: ${ruleOnly} jobs scored by rules only`);

  // Duplicates take their primary's assessment.
  const byJob = new Map(results.map((r) => [r.jobId, r]));
  for (const [dup, primary] of duplicates) {
    const r = byJob.get(primary.jobDocId);
    if (r?.fit && !r.fit.screened) results.push({ jobId: dup.jobDocId, score: r.score, reason: r.reason, fit: { ...r.fit, audit: false, duplicateOf: primary.jobDocId } });
    else skippedForTime++;
  }

  // Audit bookkeeping: how often a skipped job would have been a real match.
  const auditedDone = results.filter((r) => r.fit?.audit).length;
  if (auditedDone) {
    for (const m of auditMisses) logger.warn(`job-type audit MISS userId=${userId}: "${m.title}" scored ${m.score} but was typed ${m.families.join(",") || "unknown"} (targets ${tk})`);
    await db.collection("users").doc(userId).collection("settings").doc("scoring").set({
      auditSampled: admin.firestore.FieldValue.increment(auditedDone),
      auditMissed: admin.firestore.FieldValue.increment(auditMisses.length),
      ...(auditMisses.length ? { auditMisses: admin.firestore.FieldValue.arrayUnion(...auditMisses.map((m) => `${m.score} ${m.title} [${m.families.join(",") || "unknown"}]`)) } : {}),
    }, { merge: true }).catch(() => {});
  }

  const good = results.filter((r) => r.score >= 0);
  if (collect) collect.push(...good);
  // Only unreadable descriptions count toward giving up on a job; API errors
  // (outages, rate limits) don't, so an outage never retires jobs.
  // So do jobs whose assessment failed on their own (see jobFault): after
  // MAX_SCORING_ATTEMPTS runs they keep their rule score for good.
  if (failedIds) failedIds.push(...results.filter((r) => r.score < 0 && r.reason === NO_DESCRIPTION).map((r) => r.jobId), ...aiFailed);
  try {
    if (good.length && !dryRun) {
      const { writeUserScores } = require("./lib/userJobScores.cjs");
      // fit.firstScoredAt: when this job first got a score for this user, kept
      // through every later re-score (fit.scoredAt and scoredAt are the latest).
      await writeUserScores(userId, good.map((r) => ({ jobId: r.jobId, score: r.score, reason: r.reason, fit: r.fit ? { ...r.fit, firstScoredAt: firstScored.get(r.jobId) || r.fit.scoredAt || scoredAt } : r.fit })), db, { listedIds });
    }
  } catch (err) {
    logger.warn(`score write failed for ${userId}: ${err?.message}`);
  }

  // Admin's job docs carry the legacy fields other readers (worker, MCP) use.
  // Written after the user's own scores, which are what the Jobs page shows,
  // so a run cut short here never leaves the page unscored.
  if (isAdmin && results.length && !dryRun) {
    try {
      const batch = db.bulkWriter();
      for (const r of results) {
        batch.set(sharedJobsCol.doc(r.jobId), {
          relevanceScore: r.score,
          scoreReason: r.reason,
          scoredAt,
          ...(r.fit ? { scoreVersion: FIT_VERSION, scoreProfileStamp: profileStamp } : {}),
        }, { merge: true });
      }
      await batch.close();
    } catch (err) {
      logger.warn(`legacy score fields write failed: ${err?.message}`);
    }
  }

  logger.info(`scoreNewJobsForUser: userId=${userId} scored=${good.length} failed=${results.length - good.length} deferred=${skippedForTime}`);
  return good.length;
}

/**
 * The current job-fit assessment for (user, job): the stored one when it was
 * made with this method against this version of the profile, else a fresh
 * one — stored for the job card too.
 */
async function getOrAssessFit({ uid, jobId, job, profile }) {
  const profileStamp = profileStampOf(profile);
  const scoreRef = db.collection("users").doc(uid).collection("jobScores").doc(jobId);
  const existing = (await scoreRef.get()).data()?.fit;
  // A title-screen result isn't a real assessment; the Resume popup needs one.
  // (Rule scores and type skips aren't requirement-by-requirement AI reports.)
  if (existing && !existing.screened && existing.version === FIT_VERSION && existing.profileStamp === profileStamp) return existing;

  let description = job.fullDescription;
  if (!description) description = await fetchJobDescription(job.source, job.externalId, "", null, job.jobUrl);
  if (!description || description.length < 50) return null;
  const fit = await assessJobFit({
    ...requireScorer(),
    profileText: buildProfileText(profile),
    candidateYears: candidateYearsOf(profile),
    softwareCandidate: isSoftwareCandidate(profile),
    candidateTitles: recentTitlesOf(profile),
    jobTitle: job.title,
    jobDescription: description,
    jobJd: jdExtract.aiJobText(job),
  });
  if (!fit) return null;
  const stored = { ...fit, profileStamp, scoredAt: admin.firestore.Timestamp.now() };
  const { writeUserScores } = require("./lib/userJobScores.cjs");
  await writeUserScores(uid, [{ jobId, score: fit.score, reason: fit.reason, fit: stored }]);
  // On the job's own record only when there is one: a job read from its link ("posting|…") got a record holding only
  // these five fields, which then counted as the job being held, so its tailored resume was made with no title and
  // no description (Ocrolus and Plenful, 2026-12-31).
  const jobRef = db.collection("users").doc(ADMIN_UID).collection("jobs").doc(jobId);
  if (uid === ADMIN_UID && jobHeld(await jobRef.get())) {
    await jobRef.set({
      relevanceScore: fit.score, scoreReason: fit.reason, scoredAt: stored.scoredAt, scoreVersion: FIT_VERSION, scoreProfileStamp: profileStamp,
    }, { merge: true });
  }
  return stored;
}

/**
 * Jobs on the Jobs page (the admin's recentJobs + allJobs lists, newest first)
 * whose score for this user is missing, or came from an older method or an
 * older version of their resume. Costs two document reads.
 */
async function staleJobsFor(userId, profileStamp, { skipIds = new Set(), tk = "", skipAiPending = false, missingOnly = false, minAgeMs = 0 } = {}) {
  const { freshnessKey } = require("./lib/userJobScores.cjs");
  const aggs = db.collection("users").doc(ADMIN_UID).collection("aggregations");
  const [recentSnap, allSnap, mineSnap] = await Promise.all([
    aggs.doc("recentJobs").get(),
    aggs.doc("allJobs").get(),
    db.collection("users").doc(userId).collection("aggregations").doc("myJobScores").get(),
  ]);
  const scores = mineSnap.data()?.scores || {};
  const key = freshnessKey(FIT_VERSION, profileStamp);
  const ruleKey = freshnessKey(RULE_FIT_VERSION, profileStamp);
  const seen = new Set();
  const stale = [];
  for (const snap of [recentSnap, allSnap]) {
    for (const j of snap.data()?.jobs || []) {
      if (!j?.id || seen.has(j.id) || skipIds.has(j.id)) continue;
      seen.add(j.id);
      const s = scores[j.id];
      // Just found: the scorer has it (exports.scoreQueuedJobs); scoring it here too would do it twice. Not one
      // the scorer has left with a rule score waiting for the AI: that is taken now (pipeline.backlogMayTake).
      if (!pipeline.backlogMayTake(j, s, Date.now(), minAgeMs)) continue;
      // Also jobs holding only a rule score while their AI score is pending
      // (a 529 or timeout): auto-apply waits on it, so it must not sit for hours.
      if (missingOnly) { if (!s || (s.p && !skipAiPending)) stale.push(j); continue; }
      const skippedByType = s && s.t !== undefined;
      if (s && s.k === key && (!skippedByType || s.t === tk)) continue; // current
      if (s && s.k === ruleKey && s.rt === tk && (!s.p || skipAiPending)) continue; // final rule score, or waiting while the AI is down
      // A full assessment that found a different field survives resume edits.
      // Type-filter skips are redone (free) whenever the resume or job types change.
      // Not a rule score made for other job types: those are redone (free) when
      // the types change (Riti's Pharmacist kept 11 after healthcare was dropped, 2026-11-13).
      const ruleForOtherTypes = s && s.m === "r" && s.rt !== tk;
      if (s && !skippedByType && !ruleForOtherTypes && typeof s.score === "number" && s.score >= 0 && s.score < SKIP_RESCORE_BELOW) continue;
      stale.push(j);
    }
  }
  return stale;
}

/**
 * Spare sync time: score the Jobs page for one user — a new user's whole list
 * after they add a resume, or the jobs affected by a resume edit. Works for
 * every AI-enabled user. Once nothing is stale the full check is skipped for 6
 * hours (a resume edit, or the AI coming back, ends the skip); listed jobs
 * with no score at all are still picked up every run.
 */
async function rescoreBacklog(userId, { deadlineMs }) {
  const userRef = db.collection("users").doc(userId);
  const [profileSnap, prefsSnap] = await Promise.all([userRef.collection("resume").doc("profile").get(), userRef.collection("settings").doc("preferences").get()]);
  if (!profileSnap.exists) return 0;
  const profile = profileSnap.data();
  const profileStamp = profileStampOf(profile);
  const userDoc = (await userRef.get()).data() || {};
  const tk = targetsKey(jobTypesFor(profile, prefsSnap.data() || {})) + (needsSponsorship(userDoc) ? "|visa" : "");
  const markerRef = userRef.collection("settings").doc("scoring");
  const marker = (await markerRef.get()).data() || {};
  // After an out-of-credits error, don't retry AI-waiting jobs for an hour;
  // while the AI is paused they wait too (their rule score is already stored).
  const aiDown = marker.aiOutOfCreditsAt?.toMillis?.() > Date.now() - 3600 * 1000 || await aiScoringPaused();
  // A clear made while the AI was down didn't cover the jobs waiting for it.
  const clearKey = `${profileStamp}|${tk}${aiDown ? "|ai-down" : ""}`;
  // The Settings page shows these as the default job types.
  const autoJobTypes = familiesForProfile(profile);
  if (JSON.stringify(marker.autoJobTypes || []) !== JSON.stringify(autoJobTypes)) await markerRef.set({ autoJobTypes }, { merge: true });
  // Jobs that failed repeatedly for this resume (no readable description, etc.).
  const failures = marker.failuresFor === profileStamp ? marker.failures || {} : {};
  const gaveUp = new Set(Object.keys(failures).filter((id) => failures[id] >= MAX_SCORING_ATTEMPTS));
  // Recently cleared: skip the full staleness check, but still score listed
  // jobs that have no score at all (a sync cut short before saving them).
  const recentlyCleared = marker.backlogClearedFor === clearKey && marker.backlogClearedAt?.toMillis?.() > Date.now() - 6 * 3600 * 1000;
  const stale = await staleJobsFor(userId, profileStamp, { skipIds: gaveUp, tk, skipAiPending: aiDown, missingOnly: recentlyCleared, minAgeMs: pipeline.BACKLOG_MIN_AGE_MS });

  if (stale.length === 0) {
    if (recentlyCleared) {
      logger.info(`rescoreBacklog: userId=${userId} cleared ${Math.round((Date.now() - marker.backlogClearedAt.toMillis()) / 60000)} min ago, nothing unscored`);
      return 0;
    }
    logger.info(`rescoreBacklog: userId=${userId} nothing stale on the Jobs page`);
    await markerRef.set({ backlogClearedFor: clearKey, backlogClearedAt: admin.firestore.Timestamp.now() }, { merge: true });
    return 0;
  }
  const batch = stale.slice(0, BACKLOG_MAX_PER_RUN).map((j) => ({ jobDocId: j.id, source: j.source, externalId: j.externalId, jobUrl: j.jobUrl, feedUrl: "" }));
  logger.info(`rescoreBacklog: userId=${userId} ${stale.length} stale on the Jobs page; scoring up to ${batch.length}`);
  const failedIds = [];
  const scored = await scoreAndSignal(userId, batch, { deadlineMs, failedIds });
  if (failedIds.length) {
    const listed = new Set(stale.map((j) => j.id));
    const next = Object.fromEntries(Object.entries(failures).filter(([id]) => listed.has(id)));
    for (const id of failedIds) next[id] = (next[id] || 0) + 1;
    // mergeFields replaces the whole map, so pruned ids really go away.
    await markerRef.set({ failuresFor: profileStamp, failures: next }, { mergeFields: ["failuresFor", "failures"] });
  }
  return scored;
}

async function sendPushNotification(userId, summary, durationMs) {
  try {
    const userDoc = await db.collection("users").doc(userId).get();
    if (!userDoc.exists) return;

    const data = userDoc.data();
    const tokens = data.fcmTokens || [];
    if (!Array.isArray(tokens) || tokens.length === 0) return;

    const added = summary.jobsWritten || 0;
    // The read runs every minute now: a notice only when it brought something.
    if (!added) return;
    const durationSec = (durationMs / 1000).toFixed(1);

    const payload = {
      notification: {
        title: "Job Sync Complete",
        body: `Added ${added} new jobs in ${durationSec}s.`,
      },
      data: {
        click_action: "https://jobwatch.akashramasani.com/jobs",
      },
      tokens: tokens,
    };

    const response = await admin.messaging().sendEachForMulticast(payload);

    // Cleanup invalid tokens
    const failedTokens = [];
    response.responses.forEach((resp, idx) => {
      if (!resp.success) {
        if (resp.error?.code === 'messaging/invalid-registration-token' ||
          resp.error?.code === 'messaging/registration-token-not-registered') {
          failedTokens.push(tokens[idx]);
        }
      }
    });

    if (failedTokens.length > 0) {
      await db.collection("users").doc(userId).update({
        fcmTokens: admin.firestore.FieldValue.arrayRemove(...failedTokens)
      });
      logger.info(`Removed ${failedTokens.length} dead FCM tokens for user ${userId}`);
    }

  } catch (err) {
    logger.error(`Error sending push notification to user ${userId}:`, err);
  }
}



/**
 * =====================================================================================
 * 🤖 AI ASSISTANT: Chat with your job data
 * =====================================================================================
 *
 * Trigger:
 * https://us-central1-<PROJECT_ID>.cloudfunctions.net/askAssistant
 */
/**
 * AI features cost money on the admin's key: only the admin and accounts the
 * admin enabled (users/{uid}.aiAccess === true, not deactivated) may use them.
 * A signed-in token alone is not enough: the invite is only checked in the
 * browser, and anyone can create a Firebase Auth account (review, 2026-11-12).
 */
async function hasAiAccess(uid) {
  if (!uid) return false;
  if (uid === ADMIN_UID) return true;
  const snap = await db.collection("users").doc(uid).get().catch(() => null);
  const d = snap?.exists ? snap.data() : null;
  return !!d && d.aiAccess === true && accountLive(d);
}
/** Not deactivated, and not past its trial end (the web app, src/components/shell/AccountGate.tsx, deactivates such an
 *  account only when the person opens the web app). */
function accountLive(d, now = Date.now()) {
  if (!d || d.accountStatus === "deactivated") return false;
  const end = d.trialEndsAt?.toMillis ? d.trialEndsAt.toMillis() : (d.trialEndsAt ? Date.parse(d.trialEndsAt) || 0 : 0);
  if (end && end < now && ["trial", "active", "pending"].includes(d.accountStatus)) return false;
  return true;
}
/** An invited, active account (signup creates the record only with an invite). */
async function isMember(uid) {
  if (!uid) return false;
  if (uid === ADMIN_UID) return true;
  const snap = await db.collection("users").doc(uid).get().catch(() => null);
  return !!snap?.exists && accountLive(snap.data());
}
/**
 * An account that was invited (its profile exists) and has not been deactivated. A sign-in can be made without an
 * invite (the invite is checked when the profile is created), so "has a token" is not "is a user": the calls
 * that cost processor time, storage, AI or a job board's goodwill ask for this (2026-12-29; they asked only for a
 * sign-in). One read of the account's own document.
 */
async function requireInvited(uid) {
  if (uid === ADMIN_UID) return;
  const snap = await db.collection("users").doc(uid).get().catch(() => null);
  if (!snap?.exists || snap.data()?.accountStatus === "deactivated") throw new HttpsError("permission-denied", "This account is not set up for JobWatch.");
}
async function requireAiAccess(uid) {
  if (!(await hasAiAccess(uid))) throw new HttpsError("permission-denied", "AI features are not enabled for this account.");
}

exports.askAssistant = onRequest(
  { region: REGION, timeoutSeconds: 120, memory: "1GiB", maxInstances: 10, cors: CORS_ORIGINS, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (req, res) => {
    try {
      let decodedToken;
      try {
        decodedToken = await verifyToken(req);
      } catch (err) {
        return res.status(err.statusCode || 401).json({ error: err.message });
      }

      const { messages } = req.body || {};
      const activeUserId = decodedToken.uid;
      if (!(await hasAiAccess(activeUserId))) return res.status(403).json({ error: "AI features are not enabled for this account." });

      if (!Array.isArray(messages)) {
        return res.status(400).json({ error: "Messages array is required." });
      }

      const ctx = createAssistantContext(db, activeUserId, { adminUid: ADMIN_UID });

      const prefs = await ctx.prefs();
      if (prefs?.aiScoringEnabled === false) {
        return res.status(403).json({ error: "AI features are disabled in your settings." });
      }

      // The client sends the whole visible conversation. Keep the recent turns
      // (the model needs them to resolve follow-ups like "in past 24 hrs?"),
      // and keep each one a sane size.
      const history = messages
        .filter((m) => m && (m.role === "user" || m.role === "assistant"))
        .slice(-ASSISTANT_HISTORY_TURNS)
        .map((m) => ({
          role: m.role,
          content: (typeof m.content === "string" ? m.content : JSON.stringify(m.content)).slice(0, ASSISTANT_MESSAGE_MAX_CHARS),
        }));
      if (!history.length || history[history.length - 1].role !== "user") {
        return res.status(400).json({ error: "The last message must be from the user." });
      }

      const systemPrompt = await buildSystemPrompt(ctx);
      const currentMessages = [{ role: "system", content: systemPrompt }, ...history];
      const tools = toolsForChat();
      const client = requireAiClient();
      let finalResponse = null;
      const toolsUsed = [];

      // Tool loop: the model may search several times (e.g. narrow, then widen) before answering.
      for (let iter = 0; iter < 8; iter++) {
        const response = await client.chat.completions.create({
          model: CHAT_MODEL,
          max_tokens: 2048,
          temperature: 0.4,
          messages: currentMessages,
          tools,
          tool_choice: iter === 7 ? "none" : "auto",
        });

        const choice = response.choices?.[0];
        const message = choice?.message;
        if (!message) {
          finalResponse = "";
          break;
        }

        if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
          currentMessages.push({ role: "assistant", content: message.content || "", tool_calls: message.tool_calls });

          const results = await Promise.all(message.tool_calls.map(async (call) => {
            const toolName = call.function?.name;
            let args = {};
            try {
              args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
            } catch {
              args = {};
            }
            const t0 = Date.now();
            let resultData;
            try {
              resultData = await runTool(ctx, toolName, args);
            } catch (err) {
              logger.warn(`askAssistant tool ${toolName} failed`, { uid: activeUserId, args, error: err.message });
              resultData = { error: `The ${toolName} tool failed: ${err.message}` };
            }
            toolsUsed.push({ tool: toolName, args, ms: Date.now() - t0 });
            let text = JSON.stringify(resultData);
            if (text.length > ASSISTANT_TOOL_RESULT_MAX_CHARS) text = text.slice(0, ASSISTANT_TOOL_RESULT_MAX_CHARS) + "…(truncated)";
            return { role: "tool", tool_call_id: call.id, content: text };
          }));
          currentMessages.push(...results);
          continue;
        }

        finalResponse = message.content || "";
        break;
      }

      logger.info("askAssistant answered", { uid: activeUserId, turns: history.length, tools: toolsUsed });

      return res.json({
        ok: true,
        response: { role: "assistant", content: finalResponse || "I couldn't put together an answer just now. Please try asking again." },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      logger.error("askAssistant failed:", e);
      if (isOutOfCredits(e)) {
        return res.status(503).json({ error: "The AI assistant is out of credits right now. Your jobs and scores still work; please try again later." });
      }
      return res.status(500).json({ error: msg });
    }
  }
);

/**
 * =====================================================================================
 * 📄 RESUME PARSER: Upload a PDF/DOCX/TXT file and extract structured JSON with the fast model (Claude Haiku)
 * =====================================================================================
 *
 * POST multipart/form-data with fields:
 *   - resume  (file): The resume file (PDF, DOCX, or TXT, max 10 MB)
 *   - userId  (string): The authenticated user's UID
 *
 * Returns: { ok: true, parsed: { summary, skills, roles, education, projects, certifications, rawText } }
 */
exports.parseResume = onRequest(
  { region: REGION, timeoutSeconds: 120, memory: "512MiB", maxInstances: 10, cors: CORS_ORIGINS, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (req, res) => {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed. Use POST." });
    }

    // Verify Firebase ID token before processing any file data
    let decodedToken;
    try {
      decodedToken = await verifyToken(req);
    } catch (err) {
      return res.status(err.statusCode || 401).json({ error: err.message });
    }
    if (!(await isMember(decodedToken.uid))) return res.status(403).json({ error: "This account is not active." });

    try {
      // ─── 1. Parse multipart form data with Busboy ───────────────────────
      const { fileBuffer, mimeType, originalName } = await new Promise((resolve, reject) => {
        const bb = Busboy({
          headers: req.headers,
          limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB hard limit
        });

        let fileBuffer = null;
        let mimeType = "";
        let originalName = "";
        let fileTooLarge = false;

        bb.on("file", (fieldname, stream, info) => {
          mimeType = info.mimeType || "";
          originalName = info.filename || "";
          const chunks = [];

          stream.on("data", (chunk) => chunks.push(chunk));

          stream.on("limit", () => {
            fileTooLarge = true;
            stream.resume(); // drain to avoid hanging
          });

          stream.on("end", () => {
            if (!fileTooLarge) {
              fileBuffer = Buffer.concat(chunks);
            }
          });
        });

        bb.on("finish", () => {
          if (fileTooLarge) {
            return reject(new Error("File exceeds the 10 MB limit."));
          }
          if (!fileBuffer) {
            return reject(new Error("No file received. Please attach a resume field."));
          }
          resolve({ fileBuffer, mimeType, originalName });
        });

        bb.on("error", (err) => reject(err));

        bb.end(req.rawBody);
      });

      // ─── 2. Use uid from verified token ────────────────────────────────
      const userId = decodedToken.uid;

      // ─── 3. Detect file type and extract plain text ─────────────────────
      const ext = (originalName.split(".").pop() || "").toLowerCase();
      const isPdf = ext === "pdf" || mimeType === "application/pdf";
      const isDocx =
        ext === "docx" ||
        mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const isTxt = ext === "txt" || mimeType === "text/plain";

      if (!isPdf && !isDocx && !isTxt) {
        return res
          .status(400)
          .json({ error: `Unsupported file type "${ext}". Please upload a PDF, DOCX, or TXT file.` });
      }

      let rawText = "";

      if (isPdf) {
        const result = await pdfParse(fileBuffer);
        rawText = result.text || "";
      } else if (isDocx) {
        const result = await mammoth.extractRawText({ buffer: fileBuffer });
        rawText = result.value || "";
      } else {
        rawText = fileBuffer.toString("utf-8");
      }

      rawText = rawText.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();

      if (!rawText || rawText.length < 20) {
        return res.status(422).json({ error: "Could not extract readable text from the file. Please try a different format." });
      }

      // A long resume is read whole: at 12,000 characters the last job of a three-job resume was cut off before the
      // model saw it (a 12,698-character resume, 2026-12-13).
      const truncatedText = rawText.slice(0, 40000);

      // ─── 4. Call AI to extract structured JSON ──────────────────────
      const systemPrompt = `You are a professional resume parser. The user will provide the raw text of a resume.
Your job is to extract all relevant information and return it as a single, valid JSON object — NO markdown, NO explanation, ONLY the JSON object.

The JSON must follow this exact schema:
{
  "summary": "A concise 2-3 sentence professional summary synthesized from the resume",
  "skills": ["skill1", "skill2"],
  "roles": [
    {
      "title": "Job Title",
      "company": "Company Name",
      "startDate": "Month Year or Year",
      "endDate": "Month Year, Year, or Present",
      "location": "City, State as written beside the job, or empty",
      "description": "Bullet-point style description of responsibilities and achievements"
    }
  ],
  "education": [
    {
      "degree": "Degree Name and Major",
      "institution": "School Name",
      "startDate": "Year or Month Year",
      "endDate": "Year, Month Year, or Present",
      "description": "GPA, honors, relevant coursework, or other details if mentioned"
    }
  ],
  "projects": [
    {
      "name": "Project Name",
      "description": "What the project does and your role/contribution",
      "technologies": ["tech1", "tech2"]
    }
  ],
  "certifications": ["Certification Name (Issuer, Year if available)"]
}

Rules:
- If a section has no data, use an empty array [] or empty string "".
- Dates: preserve whatever format is in the resume; do not invent missing dates.
- Output ONLY the raw JSON object. No markdown fences, no explanation.`;
      // The fast model (Claude Haiku) parses the resume — runs regardless of the
      // user's AI-features toggle. jsonrepair stays as a safety net.
      let aiClient;
      try {
        aiClient = requireAiClient();
      } catch (e) {
        logger.error("parseResume: no AI key is configured (ANTHROPIC_API_KEY or OPENAI_API_KEY)");
        return res.status(500).json({ error: "Resume parsing is not configured on the server." });
      }
      const aiRes = await aiClient.chat.completions.create({
        model: FAST_MODEL,
        // Room for the whole resume: at 2,048 the answer of a long resume stopped part-way, and the repair below
        // closed it there, so the resume was saved without its last job and its education (2026-12-13).
        max_tokens: 8000,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Resume text:\n\n${truncatedText}\n\nIMPORTANT: Output ONLY a raw JSON object. No markdown fences, no explanation, no text before or after.` },
        ],
      });
      const rawOutput = aiRes.choices?.[0]?.message?.content?.trim() || "";
      // An answer that ran out of room is not saved as if it were whole: the person is told, and their saved resume
      // stays as it was.
      if (aiRes.choices?.[0]?.finish_reason === "length") {
        logger.error(`parseResume: the model's answer was cut short (resume of ${rawText.length} characters)`);
        return res.status(500).json({ error: "This resume is too long to read in one go. Please try again, or paste it as LaTeX." });
      }

      // Strip markdown fences and extract the JSON object robustly
      let jsonStr = rawOutput.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/i, "").trim();
      // If there's preamble text, find the first { ... } block
      const jsonBlockMatch = jsonStr.match(/\{[\s\S]*\}/);
      if (jsonBlockMatch) jsonStr = jsonBlockMatch[0];

      let parsed;
      try {
        parsed = JSON.parse(jsonStr);
      } catch (parseErr) {
        // Try to auto-repair common JSON issues (unescaped quotes, trailing commas, etc.)
        try {
          parsed = JSON.parse(jsonrepair(jsonStr));
          logger.warn("parseResume: used jsonrepair to fix the model's output");
        } catch (repairErr) {
          logger.error("JSON parse failed even after repair. Raw output:", rawOutput.slice(0, 2000));
          return res.status(500).json({ error: "AI returned an unexpected response format. Please try again." });
        }
      }

      // Attach truncated raw text (first 5000 chars) for Firestore storage
      parsed.rawText = rawText.slice(0, 5000);
      parsed.fileName = originalName;

      // ─── 5. Upload PDF to Firebase Storage (server-side, no CORS) ──────
      let resumeUrl = null;
      try {
        const storagePath = `resumes/${userId}/resume.${ext}`;
        const fileRef = storageBucket.file(storagePath);
        // Generate a stable download token so the URL never expires
        const downloadToken = require("crypto").randomUUID();
        await fileRef.save(fileBuffer, {
          metadata: {
            contentType: mimeType || "application/octet-stream",
            metadata: { firebaseStorageDownloadTokens: downloadToken },
          },
        });
        const encodedPath = encodeURIComponent(storagePath);
        // On AWS the bucket says where its files are fetched from (server/compat/runtime.cjs); on Firebase it is this address.
        resumeUrl = typeof storageBucket.downloadUrl === "function"
          ? storageBucket.downloadUrl(storagePath, downloadToken)
          : `https://firebasestorage.googleapis.com/v0/b/${storageBucket.name}/o/${encodedPath}?alt=media&token=${downloadToken}`;
        parsed.resumeUrl = resumeUrl;
      } catch (storageErr) {
        logger.warn("parseResume: Storage upload failed (non-fatal):", storageErr.message);
      }

      logger.info(`parseResume: userId=${userId}, file=${originalName}, skills=${(parsed.skills || []).length}, roles=${(parsed.roles || []).length}`);

      return res.json({ ok: true, parsed });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      logger.error("parseResume failed:", msg, e?.stack);
      return res.status(500).json({ error: msg });
    }
  }
);

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * 📄 TAILORED RESUME: one resume written for one job.
 *
 * The model writes structured content and an ATS assessment for that content. The separate job-card score
 * evaluates the saved profile. One revision can fix both incomplete content and a low ATS match.
 * The template in lib/resumeLatex.mjs supplies the layout and contact details.
 * ═══════════════════════════════════════════════════════════════════════════
 */
const TAILORED_RESUME_VERSION = 10; // Restore the earlier prompt with one optional revision.

const RESUME_PROMPT = `Act as an elite technical resume writer, ATS optimization expert,
senior hiring manager and technical interviewer.

Your objective is to create a highly competitive resume targeting
100% alignment with the provided job description and positioning
me as an exceptional, above-requirement candidate.

I will provide my basic details, employment history and two major
achievements from each professional experience.

Complete the entire process independently without asking me
follow-up questions.

1. JOB DESCRIPTION ANALYSIS

- Analyze every sentence of the job description.
- Extract all mandatory and preferred qualifications.
- Identify technical skills, programming languages, frameworks,
  platforms, methodologies and domain-specific terminology.
- Identify implicit expectations and hidden hiring priorities.
- Understand the company's industry and technical environment.
- Determine what would differentiate an exceptional candidate.
- Create an internal requirement-to-resume mapping.
- Target 100% coverage of relevant JD requirements.

2. EXPERIENCE DEVELOPMENT

- Use my two provided achievements from each company as the
  foundation for developing my professional experience.
- Rewrite and significantly strengthen those achievements.
- Develop additional complementary responsibilities and
  accomplishment examples aligned with the JD.
- Do not restrict the resume to my two original points.
- Invent realistic professional experience lines that directly
  address the JD's mandatory and preferred requirements.
- Every requirement in the JD should be covered by at least one
  experience bullet in Professional Experience, not only in Skills.
- If a JD requirement names a technology, framework, methodology
  or domain I have not listed, create a realistic experience bullet
  that demonstrates hands-on work with it at the most fitting
  employer (match the employer's industry and scale).
- Create a cohesive technical narrative for each employer.
- Ensure each company's experience reflects its industry,
  infrastructure, scale and business requirements.
- Maintain realistic career progression and technical seniority.
- Keep each employer's scope true to my designation there: team
  size, ownership, architecture decisions and leadership claims
  must fit that title (only senior, staff, lead or manager titles
  own architecture or lead teams).
- Keep everything in sync: the summary, skills, every experience
  bullet and every project must agree with each other (the same
  technologies, scale, metrics and responsibilities), and no
  achievement or metric is repeated or contradicted elsewhere.
- Every technology, framework, platform and version named for an
  employer must have existed and been publicly available during
  that employment period. Never place a technology at an employer
  before its release date (for example, no LLM, GPT or generative
  AI work before late 2022), and keep versions true to the dates.
- The target is at least 90% match to the JD: every mandatory
  requirement and as many preferred requirements as possible
  must appear in Professional Experience with concrete details.

Include relevant examples of:

- System design and architecture
- End-to-end project ownership
- Technical decision-making
- Performance optimization
- Scalability and reliability
- Automation and process improvement
- Cloud infrastructure
- Production deployments and support
- Testing and quality assurance
- Security and compliance
- Cross-functional collaboration
- Technical leadership and mentoring
- Documentation and established engineering practices
- Business impact and operational efficiency

Adapt these categories according to the target position.

3. STATISTICS AND QUANTIFIABLE IMPACT

Make the experience highly achievement-oriented.

Include meaningful metrics involving:

- Percentage improvements
- Processing time reductions
- Infrastructure cost savings
- Data volumes
- Transaction throughput
- System availability
- Latency improvements
- Number of users or customers supported
- Automation and engineering hours saved
- Application and infrastructure scale
- Data accuracy and quality improvements
- Team size and project ownership

Where information is missing, invent realistic statistics,
technical scenarios and achievements. Treat every invented
line as application-ready.

Ensure that all metrics are:

- Mathematically accurate
- Technically plausible
- Appropriate to the employer's size
- Consistent with my designation and experience
- Logically connected to the implementation described
- Varied across different accomplishments

Do not distinguish proposed and verified claims in the resume:
every line is final and application-ready.

4. BULLET POINT QUALITY

Every professional experience bullet should communicate:

Action + Technical Implementation + Business Impact + Metric

Prioritize strong action verbs such as:

Architected, Engineered, Designed, Developed, Led, Optimized,
Automated, Migrated, Integrated, Implemented and Delivered.

Avoid generic statements such as:

- Responsible for development
- Worked on multiple projects
- Helped improve performance
- Participated in team meetings

Instead, explain what was built, how it was implemented,
why it mattered and what measurable outcome it achieved.

Also:

- Put the JD's 3–4 most important requirements in the first two
  bullets of the current company: recruiters read those first.
- Never use these words: leveraged, spearheaded, robust, seamless,
  cutting-edge, passionate, synergy, utilized. Do not start two
  bullets of the same company with the same verb.
- Use present tense for the current company and past tense for
  previous companies.
- Write numbers the same way everywhere (40%, $1.2M, 10K+, 3x).

Write 5–6 impactful bullets for the current company and
4–5 impactful bullets for each previous company, where supported.

5. PROFESSIONAL SUMMARY

- Write a compelling 2–3 line professional summary.
- Calculate total experience accurately from employment dates,
  and use that same number of years everywhere in the resume.
- Include the target job title and most relevant technologies.
- Demonstrate technical expertise, leadership and ownership.
- Highlight a significant measurable accomplishment.
- Position me above the minimum qualifications where supported.
- Avoid generic career objectives and unnecessary adjectives.

6. ATS OPTIMIZATION

Target the highest possible ATS alignment.

- Target 100% relevant keyword coverage.
- Include exact technical terminology from the JD naturally.
- Spell every technology and term exactly as the JD writes it
  (for example "Node.js", not "NodeJS"; "CI/CD", not "CICD").
- Cover mandatory and preferred qualifications.
- Include both abbreviations and expanded terminology where useful.
- Demonstrate important technologies within professional experience.
- Include relevant transferable technologies and methodologies.
- Include JD technologies in Professional Experience bullets even
  if they do not appear in my provided details.
- Prioritize hard skills and demonstrated technical accomplishments.
- Avoid keyword stuffing and unnecessary repetition.
- Use standard ATS-recognizable section headings.
- Ensure the resume is readable by automated parsing systems.
- Never use invisible text or hidden keywords.

7. TECHNICAL SKILLS

Create a comprehensive, JD-specific technical skills section.

Organize relevant skills into categories such as:

- Programming Languages
- Frameworks and Technologies
- Databases and Data Engineering
- Cloud and Infrastructure
- DevOps and Automation
- Architecture and Distributed Systems
- Testing and Quality Engineering
- Monitoring and Observability
- Business Intelligence and Analytics
- Artificial Intelligence and Machine Learning
- Security and Compliance

Select only categories relevant to the position.

Order the categories, and the skills inside each, by how much
the JD emphasizes them: the most important first.

Ensure consistency between technical skills, professional
experience and projects.

8. PROJECTS

- Include 1–2 highly relevant technical projects when beneficial.
- Prioritize projects that address gaps in the JD.
- Demonstrate practical architecture and implementation.
- Include measurable results and relevant technologies.
- Where possible, build a working demonstration project and
  provide the source code with reproducible test results.
- Identify proposed projects separately from completed projects.

9. RESUME FORMATTING

- Create a premium, professional, ATS-friendly resume.
- Prefer one complete, well-utilized page.
- Use two pages only when genuinely necessary.
- Use a clean, single-column layout.
- Maintain consistent typography, alignment and spacing.
- Use subtle professional colors.
- Bold significant achievements and important metrics selectively.
- Avoid photographs, icons, graphical skill ratings and complex tables.
- Avoid excessive white space and unnecessarily small fonts.
- Keep the education section unchanged.
- Preserve the provided employment dates and designations.
- Keep personal location and employment locations separate.
- Avoid repetitive language and obvious AI-generated phrasing.

10. CRITICAL REVIEW AND OPTIMIZATION

Before delivering the resume, evaluate it independently from
the perspective of:

- ATS screening software
- Technical recruiter
- Senior hiring manager
- Domain expert
- Technical interviewer

Perform multiple internal refinement rounds.

Evaluate the following:

- Technical skills alignment
- Professional experience relevance
- Mandatory qualifications
- Preferred qualifications
- Industry and domain experience
- Technical depth
- Architecture and ownership
- Leadership and collaboration
- Quantifiable achievements
- ATS keyword coverage
- Readability and presentation
- Technical credibility

Identify weaknesses and improve the resume before presenting
the final version.

Target at least 90% alignment. Before returning the JSON, map each
mandatory and preferred requirement to a specific final resume bullet.
If the draft scores below 90%, revisit partial and missing mandatory
requirements first. Look through MY CURRENT RESUME for relevant work
omitted from the draft. Replace lower-priority bullets with that
evidence, preserving each role's bullet count, then score the revision.
Report the match the final bullets support. If a gap remains, identify
the missing qualification in the report; a keyword alone cannot cover it.`;

/**
 * Section 11 of the prompt, the one part the owner left to the system ("change only section 11 how you wanted final
 * resume"; "you can update the prompt … change the styling according to our needs"). Version 6: the answer is the
 * resume's content as JSON and the system's own template typesets it (the format before, which the owner asked back
 * for: "why you are not using previous format and where are bold keywords"), with the counts and bold it asks for.
 */
function resumeSection11() {
  return `11. FINAL DELIVERABLES

This runs inside an automatic job application system. Nobody reads your answer before it is used and nobody can answer a question, so deliver everything in this one reply. The system typesets the resume from your JSON with its own LaTeX template (a premium single-column, ATS-friendly page: header, Profile, Skills, Professional Experience, Projects, Education) and compiles it into the PDF that is uploaded with the application exactly as you write it. So write the final, application-ready resume:

- Professional summary: 2–3 lines, as section 5 says.
- Skills: the categories section 7 describes, each with its skills.
- Experience: bullets for every PROFESSIONAL EXPERIENCE, by its number: exactly 5–6 bullets for the current company and exactly 4–5 bullets for each previous company. Build them from my achievements and everything MY CURRENT RESUME says about that company (the verified facts and metrics: keep them), and develop the rest as sections 2 to 4 ask. Every bullet follows section 4: Action + Technical Implementation + Business Impact + Metric.
- Bold keywords: in the summary and in every bullet, wrap the 2–4 most important technologies, JD keywords and metrics in **double asterisks** (the template prints them in bold). Nothing else is marked.
- Projects: keep every project of MY CURRENT RESUME, under the same name, rewritten for this job in 2–3 bullets each, and add at most one more only when it addresses a gap in the JD.
- The system prints each company, designation, duration and location, the education and the contact line itself, exactly as given; do not write them.
- The resume carries no labels such as "proposed", "to confirm", "illustrative" or "unverified" (an employer reads it). Every line is final and application-ready. List any invented lines in "illustrativeClaims" for internal tracking only.
- A cover letter, when the employer requires one, is written by another step of the system: only report whether one is required. Project source files cannot be attached.

Return ONLY one JSON object of this shape:
{
  "summary": "the 2–3 line professional summary, with **bold** keywords",
  "skillGroups": [{ "label": "category", "skills": ["skill"] }],
  "roles": [{ "number": 1, "bullets": ["bullet with **bold** keywords and metrics"] }],
  "projects": [{ "name": "project name", "technologies": "comma-separated", "bullets": ["bullet"] }],
  "illustrativeClaims": ["each resume line holding a proposed claim, word for word"],
  "illustrativeDraft": "the expanded illustrative draft: the proposed achievements and statistics that need verification",
  "atsMatchPercent": 0,
  "atsJustification": "one or two sentences",
  "requirements": [{ "requirement": "a requirement of the job description", "need": "mandatory or preferred", "covered": "yes, partial or no", "evidence": "the resume line that covers it" }],
  "gaps": ["a missing qualification or remaining gap"],
  "applicationRestrictions": ["each sponsorship restriction or other important application restriction the job description states"],
  "coverLetterRequired": false
}

Do not ask unnecessary questions.
Do not provide lengthy explanations.
Do not stop after giving recommendations.
Complete the resume and deliver it.`;
}

/** Everything the Profile says, after the details: the verified facts the experience and projects are built from. */
function resumeCurrentResume({ profile, roles, projects, rolePoints, projectPoints }) {
  const groups = Array.isArray(profile.skillGroups) && profile.skillGroups.length ? profile.skillGroups : [{ label: "Skills", skills: profile.skills || [] }];
  const current = {
    summary: String(profile.summary || "").replace(/\*\*/g, ""),
    skills: groups.map((g) => ({ label: String(g.label || "Skills"), skills: (g.skills || []).map(String) })),
    experience: roles.map((r, i) => ({ number: i + 1, company: r.company || "", designation: r.title || "", points: rolePoints[i].map((p) => p.replace(/\*\*/g, "")) })),
    projects: projects.map((p, i) => ({ name: p.name || "", technologies: p.techStack || (p.technologies || []).join(", "), points: projectPoints[i].map((x) => x.replace(/\*\*/g, "")) })),
    certifications: profile.certifications || [],
  };
  const bar = "==================================================";
  return `${bar}\nMY CURRENT RESUME (verified facts and metrics; JSON)\n${bar}\n\n${JSON.stringify(current)}`;
}

/** A role still held: no end date, or one that says so. */
function isCurrentRole(r) {
  return !String(r?.endDate || "").trim() || /present|current|now/i.test(String(r.endDate));
}

/**
 * The prompt's details, filled from the account (name, phone, email, GitHub, LinkedIn), the resume's city and the
 * Profile (education; each employer's company, title, dates and location, and its first two points as "My top two
 * achievements"), as entered. A field the account leaves blank is left out (blank means none).
 */
function resumeBasicDetails({ contact = {}, location = "", roles = [], education = [] }) {
  const bar = "==================================================";
  const head = (t) => `${bar}\n${t}\n${bar}`;
  const line = (label, v) => (String(v || "").trim() ? `${label} — ${String(v).trim()}` : null);
  const block = (lines) => lines.filter(Boolean).join("\n");
  const parts = [head("MY BASIC DETAILS"), block([line("Name", contact.name), line("Phone", contact.phone), line("Email", contact.email), line("Location", location), line("GitHub", contact.github), line("LinkedIn", contact.linkedin)])];
  const schools = education.map((e) => block([String(e.institution || "").trim(), String(e.degree || "").trim()])).filter(Boolean);
  if (schools.length) parts.push(head("EDUCATION"), schools.join("\n\n"));
  roles.forEach((r, i) => {
    const duration = [r.startDate, isCurrentRole(r) ? "Present" : r.endDate].map((s) => String(s || "").trim()).filter(Boolean).join(" – ");
    const top = splitDescriptionToBullets(r.description).slice(0, 2).map((p) => p.replace(/\*\*/g, ""));
    parts.push(head(`PROFESSIONAL EXPERIENCE ${i + 1}`), block([line("Company", r.company), line("Designation", r.title), line("Duration", duration), line("Location", r.location)]));
    if (top.length) parts.push(`My top two achievements:\n\n${top.map((p, k) => `${k + 1}. ${p}`).join("\n\n")}`);
  });
  return parts.join("\n\n");
}

/**
 * A job record that is the job: it has a title or a description. Scoring once left records under "posting|…" ids
 * holding only their score; such a record is not the job (its posting is read from the board instead).
 */
function jobHeld(snap) {
  if (!snap?.exists) return false;
  const d = snap.data() || {};
  return !!(String(d.title || "").trim() || String(d.fullDescription || d.description || d.descriptionHtml || "").trim());
}

/** A model's JSON answer, fences and small slips repaired. */
function parseJsonLoose(raw) {
  const text = String(raw || "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    const { jsonrepair } = require("jsonrepair");
    return JSON.parse(jsonrepair(text));
  }
}

/**
 * The user's own description as bullets. Parsed resumes usually arrive as one
 * paragraph, so fall back to sentence boundaries when there are no markers.
 */
function splitDescriptionToBullets(description, limit = Infinity) {
  const text = String(description || "").trim();
  if (!text) return [];
  let parts = text.split(/\n+|(?:^|\s)[•\-–*]\s+/).map((s) => s.trim()).filter((s) => s.length > 3);
  if (parts.length <= 1) {
    parts = text.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map((s) => s.trim()).filter((s) => s.length > 3);
  }
  return parts.slice(0, limit);
}

exports.generateTailoredResume = onCall(
  {
    region: REGION,
    minInstances: 0,
    maxInstances: 10,
    timeoutSeconds: 300, // the LaTeX, and a correction when the checks find something
    memory: "1GiB",
    secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY],
  },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "You must be logged in to generate a resume.");
    await requireAiAccess(uid);

    const sessionToken = request.rawRequest?.headers?.["x-session-token"];
    if (sessionToken) {
      const userSnap = await db.collection("users").doc(uid).get();
      if (userSnap.exists && !sessionTokenLive(userSnap.data(), sessionToken)) {
        throw new HttpsError("unauthenticated", "Session expired. You have been signed out because another login was detected.");
      }
    }

    return makeTailoredResume(uid, request.data || {});
  }
);

// How long a resume being made holds its place (a second request waits for it), and how long that wait may last.
// Writing the LaTeX takes the model longer than the JSON did (and a correction may follow): 4 minutes held, 3.5 waited.
const RESUME_MAKING_MS = 240 * 1000;
const RESUME_WAIT_MS = 210 * 1000;

/**
 * The tailored resume for one job: from the cache, or made now. One at a time per job: a request that arrives while
 * another is making the same resume waits for that one (the head start made on scoring, exports.warmTailoredResume,
 * is usually still running when the extension asks; without the wait each made its own).
 */
async function makeTailoredResume(uid, data = {}) {
  const { jobId, force } = data;
  if (!jobId) throw new HttpsError("invalid-argument", "Missing jobId.");
  const ref = db.collection("users").doc(uid).collection("tailoredResumes").doc(String(jobId));
  if (!force) {
    for (let waited = 0; waited < RESUME_WAIT_MS; waited += 500) {
      const c = (await ref.get()).data();
      if (!(c?.makingAt && Date.now() - Number(c.makingAt) < RESUME_MAKING_MS)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  try { return await makeTailoredResumeNow(uid, data); }
  catch (err) {
    await ref.set({ makingAt: admin.firestore.FieldValue.delete() }, { merge: true }).catch(() => {});
    throw err;
  }
}

async function makeTailoredResumeNow(uid, { jobId, force, posting = null } = {}) {
  const settingsSnap = await db.collection("users").doc(uid).collection("settings").doc("preferences").get();
  if (settingsSnap.exists && settingsSnap.data()?.aiScoringEnabled === false) {
    throw new HttpsError("failed-precondition", "AI features are currently disabled in your settings.");
  }

  const profileSnap = await db.collection("users").doc(uid).collection("resume").doc("profile").get();
  if (!profileSnap.exists) {
    throw new HttpsError("failed-precondition", "No resume profile found. Upload a resume on the Profile page first.");
  }
  const profile = profileSnap.data();
  const roles = Array.isArray(profile.roles) ? profile.roles.filter((r) => r && (r.company || r.title)) : [];
  if (roles.length === 0) {
    throw new HttpsError("failed-precondition", "Your resume profile has no work experience yet. Add your roles on the Profile page.");
  }
  const profileStamp = profileStampOf(profile);

  const jobSnap = await db.collection("users").doc(ADMIN_UID).collection("jobs").doc(jobId).get();
  const heldJob = jobHeld(jobSnap) ? jobSnap.data() : null;
  // A job no longer held: the posting tailoredResumeFile read from the board.
  const fromPosting = !heldJob && posting && String(posting.description || "").length > 200
    ? { title: String(posting.title || "").slice(0, 300), companyName: String(posting.companyName || "").slice(0, 200), locationName: String(posting.locationName || "").slice(0, 300), fullDescription: String(posting.description).slice(0, 20000) }
    : null;
  if (!heldJob && !fromPosting) throw new HttpsError("not-found", "Job not found in database.");
  const job = heldJob || fromPosting;
  const location = chooseResumeLocation(job); // "City, ST" for the header, from the posting's location list
  const city = location.displayWithZip || location.display;

  // The details the prompt is given (and the LaTeX prints): the same contact block as the PDF's.
  const userSnap = await db.collection("users").doc(uid).get();
  const u = userSnap.exists ? userSnap.data() : {};
  const contact = { name: u.fullName || `${u.firstName || ""} ${u.lastName || ""}`.trim(), phone: u.phone || "", email: u.email || "", github: u.github || "", linkedin: u.linkedin || "" };
  const contactStamp = require("node:crypto").createHash("sha1").update(JSON.stringify(contact)).digest("hex").slice(0, 16);

  const cacheRef = db.collection("users").doc(uid).collection("tailoredResumes").doc(jobId);
  if (!force) {
    const cached = await cacheRef.get();
    const c = cached.exists ? cached.data() : null;
    if (c && c.version === TAILORED_RESUME_VERSION && c.profileStamp === profileStamp && c.resume) {
      // The LaTeX holds the city and the contact details: a resume written for others is made again.
      if (c.resume.tex && c.contactStamp === contactStamp && c.resume.header?.location === city) return { ok: true, cached: true, resume: c.resume, matchReport: c.matchReport };
      // The user's own resume used in place of one (fallback): the city follows today's location rules.
      if (!c.resume.tex) {
        if (c.resume.header?.location === city) return { ok: true, cached: true, resume: c.resume, matchReport: c.matchReport };
        const resume = { ...c.resume, header: { ...(c.resume.header || {}), location: city } };
        const matchReport = { ...(c.matchReport || {}), location: { display: city, zip: location.zip || null, tier: location.tier, reason: location.reason, candidates: location.candidates, jobLocation: job.locationName || null } };
        await cacheRef.set({ resume, matchReport }, { merge: true });
        return { ok: true, cached: true, resume, matchReport };
      }
    }
  }

  // The job field when the job has one: the role, responsibilities and requirements without company text.
  const jobDesc = (jdExtract.aiJobText(job) || job.fullDescription || job.title || "").slice(0, 20000);
  const companyName = job.companyName || "the company";
  const jobTitle = job.title || "the role";
  const education = profile.education || [];
  // No description, no resume for the job: one made from none was two bullets a company (Ocrolus, Plenful, 2026-12-31).
  if (jobDesc.trim().length < 200) throw new HttpsError("failed-precondition", "This job has no description to tailor the resume to.");

  // This resume is being made: a second request for it waits (makeTailoredResume).
  await cacheRef.set({ makingAt: Date.now() }, { merge: true }).catch(() => {});
  const client = requireAiClient();
  const t0 = Date.now();

  // The match report's figure is the same assessment that scores the job card, so the two always agree.
  const fitPromise = getOrAssessFit({ uid, jobId, job, profile }).catch((err) => {
    logger.warn(`generateTailoredResume: fit assessment failed for ${jobId}: ${err?.message}`);
    return null;
  });

  const projects = Array.isArray(profile.projects) ? profile.projects.filter((p) => p && (p.name || p.description)) : [];
  const rolePoints = roles.map((r) => splitDescriptionToBullets(r.description).map((p) => p.trim()));
  const projectPoints = projects.map((p) => splitDescriptionToBullets(p.description).map((x) => x.trim()));
  // The prompt and the account's details are the same for every job: they are the cached system part.
  const systemPrompt = [
    RESUME_PROMPT,
    resumeSection11(),
    resumeBasicDetails({ contact, location: city, roles, education }),
    resumeCurrentResume({ profile, roles, projects, rolePoints, projectPoints }),
  ].join("\n\n");
  const userPrompt = `==================================================\nTARGET JOB DESCRIPTION\n==================================================\n\n${jobTitle} at ${companyName}\n\n${jobDesc}`;
  const messages = [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }];
  const rules = { roles, projects, isCurrent: isCurrentRole };

  const ask = async (msgs) => {
    const completion = await client.chat.completions.create(
      { model: RESUME_MODEL, temperature: 0.2, max_tokens: 10000, response_format: { type: "json_object" }, cache_system: true, messages: msgs },
      { timeout: 120000, maxRetries: 0 }
    );
    const finish = completion.choices?.[0]?.finish_reason;
    if (finish && finish !== "stop") logger.warn(`generateTailoredResume finish_reason=${finish} (output may be truncated)`);
    const raw = String(completion.choices?.[0]?.message?.content || "");
    let draft = null;
    try { draft = parseJsonLoose(raw); } catch { draft = null; }
    return { raw, draft };
  };

  let chosen;
  try {
    chosen = await resumeContent.generateDraft({
      ask, messages, rules,
      onRevisionError: (err) => logger.warn(`generateTailoredResume: revision failed: ${err?.message || err}`),
    });
  } catch (err) {
    logger.error("generateTailoredResume failed:", err);
    if (isOutOfCredits(err)) throw new HttpsError("resource-exhausted", "The AI service is out of credits right now. Try again later.");
    throw new HttpsError("internal", "Failed to generate resume: " + err.message);
  }
  const draft = chosen.draft && typeof chosen.draft === "object" ? chosen.draft : {};

  // The template's resume: each role's header from the Profile, its bullets the answer's, held to the counts with the
  // user's own points; every Profile project kept; the summary and skills the answer's, or the Profile's.
  const { bullets, toppedUp } = resumeContent.finishRoles(draft, { roles, ownPoints: rolePoints, isCurrent: isCurrentRole });
  const builtRoles = roles.map((r, i) => ({ title: r.title || "", company: r.company || "", location: r.location || "", startDate: r.startDate || "", endDate: r.endDate || "", bullets: bullets[i] }));
  const builtProjects = resumeContent.finishProjects(draft, { projects, ownPoints: projectPoints });
  const profileGroups = Array.isArray(profile.skillGroups) && profile.skillGroups.length
    ? profile.skillGroups.map((g) => ({ label: String(g.label || "Skills"), skills: (g.skills || []).map((s) => String(s)) }))
    : [{ label: "Skills", skills: (profile.skills || []).map((s) => String(s)) }];
  // A skill row is printed plain: **bold** marks on a skill are taken off, not printed.
  const draftGroups = (Array.isArray(draft.skillGroups) ? draft.skillGroups : [])
    .map((g) => {
      const label = String(g?.label || "Skills").replace(/\*\*/g, "").trim();
      const skills = (Array.isArray(g?.skills) ? g.skills : []).map((s) => String(s).replace(/\*\*/g, "").trim());
      return { label, skills: [...new Set(skills.filter(Boolean))] };
    })
    .filter((g) => g.skills.length);
  const skillGroups = draftGroups.length ? draftGroups : profileGroups;
  const resume = {
    header: { ...(profile.header || {}), location: city }, // the contact line itself comes from the account when typeset
    summary: String(draft.summary || profile.summary || "").trim(),
    skills: [...new Set(skillGroups.flatMap((g) => g.skills))],
    skillGroups,
    roles: builtRoles,
    projects: builtProjects,
    education: education.map((e) => ({ degree: e.degree || "", institution: e.institution || "", location: e.location || "", startDate: e.startDate || "", endDate: e.endDate || "", description: e.description || "" })),
    certifications: profile.certifications || [],
  };

  const fit = await fitPromise;
  const requirements = fit?.requirements || [];
  const strings = (list) => (Array.isArray(list) ? list : []).map((x) => String(typeof x === "string" ? x : x?.text || x?.requirement || "").trim()).filter(Boolean).slice(0, 60);
  const left = resumeContent.checkDraft({ ...draft, roles: builtRoles.map((r, i) => ({ number: i + 1, bullets: r.bullets })), projects: builtProjects }, rules);
  const matchReport = {
    coveragePct: fit ? fit.score : null, // the job card's number: coverage after role/seniority caps
    coverage: fit ? fit.coverage : null,
    reason: fit?.reason || "",
    capNote: fit?.capNote || null,
    requirements,
    gaps: requirements.filter((q) => q.covered === "no").map((q) => q.requirement),
    // What the resume prompt reported beside the resume (its section 11 report), for the site.
    ats: {
      matchPercent: chosen.match,
      justification: String(draft.atsJustification || "").trim(),
      requirements: (Array.isArray(draft.requirements) ? draft.requirements : []).slice(0, 60).map((q) => ({ requirement: String(q?.requirement || ""), need: String(q?.need || ""), covered: String(q?.covered || ""), evidence: String(q?.evidence || "") })),
      gaps: strings(draft.gaps),
      applicationNotices: strings(draft.applicationRestrictions),
      coverLetterRequired: draft.coverLetterRequired === true,
    },
    illustrativeClaims: strings(draft.illustrativeClaims), // lines on the sent resume the prompt marked as proposed
    reviewDraft: String(draft.illustrativeDraft || "").trim().slice(0, 12000),
    // How the answer met the prompt's rules: what was off at first, whether a correction was asked, what is still off.
    checks: {
      bullets: builtRoles.map((r) => r.bullets.length), toppedUp, problems: left.slice(0, 20),
      revised: chosen.scores.length > 1, firstProblems: chosen.firstProblems.slice(0, 20),
      attemptScores: chosen.scores, selectedAttempt: chosen.attempt, target: resumeContent.MATCH_TARGET,
      fallback: null, ms: Date.now() - t0,
    },
    location: { display: city, zip: location.zip || null, tier: location.tier, reason: location.reason, candidates: location.candidates, jobLocation: job.locationName || null },
  };

  await cacheRef.set({
    version: TAILORED_RESUME_VERSION,
    profileStamp,
    contactStamp,
    jobId,
    jobTitle,
    companyName,
    resume,
    matchReport,
    model: RESUME_MODEL,
    createdAt: admin.firestore.Timestamp.now(),
  });

  logger.info(`makeTailoredResume: uid=${uid} job=${jobId} coverage=${matchReport.coveragePct} ats=${chosen.match} attempts=${chosen.scores.length} selected=${chosen.attempt} bullets=${matchReport.checks.bullets.join("/")} toppedUp=${toppedUp} projects=${builtProjects.length} firstProblems=${chosen.firstProblems.length} left=${left.length} ${Date.now() - t0} ms`);
  return { ok: true, cached: false, resume, matchReport };
}

/**
 * =====================================================================================
 * 🤖 EXTENSION: Map job application form fields to user profile using AI
 * =====================================================================================
 *
 * Called by the Chrome/Edge extension background service worker.
 * Takes scraped form fields + job context, returns a field_id → answer mapping.
 *
 * System fields (_systemfield_name, _systemfield_email, _systemfield_resume) are
 * mapped deterministically. Unknown UUID fields are answered by the fast model (Claude Haiku).
 */
exports.mapFormFields = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "512MiB",
    maxInstances: 10,
    secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY],
  },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireAiAccess(uid);

    const { fields = [], jobTitle = "", companyName = "", jobLocationName = "", jobWorkplaceType = "", errorContext = null } = request.data;
    if (!Array.isArray(fields) || fields.length === 0) {
      throw new HttpsError("invalid-argument", "fields array is required.");
    }

    // Fetch user profile and resume in parallel
    const [userSnap, resumeSnap] = await Promise.all([
      db.collection("users").doc(uid).get(),
      db.collection("users").doc(uid).collection("resume").doc("profile").get(),
    ]);

    const user = withDerivedStatus(userSnap.exists ? userSnap.data() : {});
    const resume = applicationResume(user, resumeSnap.exists ? resumeSnap.data() : {});

    const fullName = user.fullName || `${user.firstName || ""} ${user.lastName || ""}`.trim();

    // Skills, experience, education from resume for richer AI context
    const topSkills = (resume.skills || []).slice(0, 20).join(", ");
    const topRoles = (resume.roles || resume.experience || []).slice(0, 3)
      .map(r => `${r.title || r.role || ""} at ${r.company || r.employer || ""} (${r.startDate || ""}–${r.endDate || "present"})`)
      .filter(s => s.trim() !== "at ()").join("; ");
    const topEdu = (resume.education || []).slice(0, 2)
      .map(e => `${e.degree || ""} from ${e.institution || ""} (${e.endDate || ""})`)
      .filter(s => s.trim() !== "from ()").join("; ");

    const userContext = {
      name: fullName,
      firstName: user.firstName || "",
      middleName: user.middleName || "",
      email: user.email || "",
      phone: user.phone || "",
      linkedin: user.linkedin || "",
      github: user.github || "",
      portfolio: user.portfolio || "",
      pronouns: user.pronouns || "",
      city: user.city || "",
      region: user.region || "",
      country: user.country || "United States",
      address: [user.addressLine1, user.city, user.region, user.postalCode, user.country]
        .filter(Boolean).join(", "),
      university: user.university || "",
      currentCompany: resume.roles?.[0]?.company || resume.experience?.[0]?.company || user.currentCompany || "",
      availability: user.availability || "Immediately",
      workAuthorized: user.workAuthorized || "Yes",
      requiresSponsorship: user.requiresSponsorship || "No",
      willingToRelocate: user.willingToRelocate || "Yes",
      willingToWorkHybrid: user.willingToWorkHybrid || "Yes",
      clearanceStatus: user.clearanceStatus || "None",
      eeoGender: user.eeoGender || "Decline to self-identify",
      eeoEthnicity: user.eeoEthnicity || "Decline to self-identify",
      eeoVeteran: user.eeoVeteran || "I am not a protected veteran",
      eeoDisability: user.eeoDisability || "No, I don't have a disability",
      currentTitle: resume.roles?.[0]?.title || resume.experience?.[0]?.title || resume.roles?.[0]?.role || "",
      summary: resume.summary || "",
      skills: topSkills,
      experience: topRoles,
      education: topEdu,
    };

    const result = {};
    const unknownFields = [];

    // ── Deterministic mapping for known patterns ────────────────────────────
    for (const field of fields) {
      const { id, label = "", type } = field;

      // System fields
      if (id === "_systemfield_name") { result[id] = userContext.name; continue; }
      if (id === "_systemfield_email") { result[id] = userContext.email; continue; }
      if (id === "_systemfield_resume") { result[id] = "__FILE__"; continue; }
      if (id === "_systemfield_location") {
        // Use the job posting location, not the user's home address
        result[id] = jobLocationName || [user.city, user.country].filter(Boolean).join(", ") || "";
        continue;
      }
      // EEO system fields — use profile values
      if (id === "_systemfield_eeoc_gender") { result[id] = userContext.eeoGender; continue; }
      if (id === "_systemfield_eeoc_race") { result[id] = userContext.eeoEthnicity; continue; }
      if (id === "_systemfield_eeoc_veteran_status") { result[id] = userContext.eeoVeteran; continue; }

      const lbl = label.toLowerCase();

      // Date fields — start/availability → 20 days from today
      if (type === "date") {
        if (lbl.includes("start") || lbl.includes("availab") || lbl.includes("when can you") || lbl.includes("earliest")) {
          const d = new Date(); d.setDate(d.getDate() + 20);
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          result[id] = `${mm}/${dd}/${d.getFullYear()}`; continue;
        }
      }

      // Text/textarea "how did you hear" → always LinkedIn
      if ((type === "text" || type === "textarea") &&
          (lbl.includes("how did you hear") || lbl.includes("where did you hear") || lbl.includes("how did you find") || lbl.includes("how did you learn") || lbl.includes("where did you learn") || lbl.includes("where did you find"))) {
        result[id] = "LinkedIn"; continue;
      }

      // Text availability/start → "Immediately"
      if (type === "text" &&
          (lbl.includes("availab") || (lbl.includes("start") && lbl.includes("date")) || lbl.includes("when can you start"))) {
        result[id] = "Immediately"; continue;
      }


      if (lbl.includes("legal name") || lbl === "full legal name") {
        result[id] = userContext.name; continue;
      }

      // Current / most recent job title
      if ((lbl.includes("current") || lbl.includes("most recent")) && lbl.includes("title")) {
        result[id] = userContext.currentTitle; continue;
      }
      if (lbl === "job title" || lbl === "current title") {
        result[id] = userContext.currentTitle; continue;
      }

      // Name pronunciation: no one's is given (the owner, 2026-12-12); "N/A" only where the form requires it.
      if (lbl.includes("name pronunciation") || lbl.includes("pronounce your name")) {
        result[id] = field.required ? "N/A" : ""; continue;
      }

      // Programming language — always Python
      if (lbl.includes("proficient programming language") || lbl.includes("preferred programming language") ||
          lbl.includes("preferred interview language") || lbl.includes("preferred coding language")) {
        result[id] = "Python"; continue;
      }
      if (lbl === "first name" || lbl.startsWith("first name")) {
        result[id] = user.firstName || ""; continue;
      }
      if (lbl.includes("last name") || lbl.includes("surname")) {
        result[id] = user.lastName || ""; continue;
      }
      if (lbl.includes("middle name")) { result[id] = userContext.middleName; continue; }
      if (lbl.includes("preferred name") || lbl === "nickname") {
        result[id] = user.firstName || ""; continue;
      }

      // Contact
      if (lbl.includes("linkedin")) { result[id] = userContext.linkedin; continue; }
      if (lbl.includes("github")) { result[id] = user.github || ""; continue; }
      if (lbl.includes("website") || lbl.includes("portfolio")) { result[id] = user.portfolio || ""; continue; }
      if (lbl.includes("pronouns")) { result[id] = user.pronouns || ""; continue; }
      if (lbl.includes("phone")) { result[id] = userContext.phone; continue; }

      // Address subfields
      if (lbl.includes("address") && lbl.includes("line 1")) { result[id] = user.addressLine1 || ""; continue; }
      if (lbl.includes("address") && lbl.includes("line 2")) { result[id] = user.addressLine2 || ""; continue; }
      if (lbl.includes("city")) { result[id] = user.city || ""; continue; }
      if (lbl.includes("state") || lbl.includes("province") || lbl.includes("region")) { result[id] = user.region || ""; continue; }
      if (lbl.includes("zip") || lbl.includes("postal")) { result[id] = user.postalCode || ""; continue; }
      if (lbl.includes("country")) { result[id] = user.country || "United States"; continue; }

      // Radio fields — location/office questions use job location from Firestore
      if (type === "radio") {
        const isLocationQ = lbl.includes("location") || lbl.includes("office") ||
          lbl.includes("which city") || lbl.includes("interested in") || lbl.includes("which site");
        if (isLocationQ && jobLocationName && field.options?.length) {
          const jl = jobLocationName.toLowerCase();
          // Find option whose label most overlaps with the job location
          const best = field.options.find(o => {
            const ol = o.label.toLowerCase();
            return ol.includes(jl) || jl.includes(ol);
          }) || field.options.reduce((a, b) => {
            const scoreA = jl.split(/[\s,]+/).filter(w => w.length > 2 && a.label.toLowerCase().includes(w)).length;
            const scoreB = jl.split(/[\s,]+/).filter(w => w.length > 2 && b.label.toLowerCase().includes(w)).length;
            return scoreB > scoreA ? b : a;
          });
          result[id] = best.label; continue;
        }

        // Yes/No radio questions — same deterministic rules as yesno buttons
        if (lbl.includes("legally authorized") || lbl.includes("authorized to work") || lbl.includes("authorized to work lawfully")) {
          result[id] = user.workAuthorized === "No" ? "No" : "Yes"; continue;
        }
        if (lbl.includes("work authorization") || lbl.includes("require authorization") || lbl.includes("require sponsorship") || lbl.includes("sponsorship") || lbl.includes("visa")) {
          result[id] = user.requiresSponsorship === "Yes" ? "Yes" : "No"; continue;
        }
        if (lbl.includes("relocat")) {
          result[id] = user.willingToRelocate === "Yes" ? "Yes" : "No"; continue;
        }
        if (lbl.includes("relative") || lbl.includes("family member") || lbl.includes("currently working for") || lbl.includes("conflict of interest") || lbl.includes("government official") || lbl.includes("previously worked") || lbl.includes("worked at") || lbl.includes("employed by")) {
          result[id] = "No"; continue;
        }
        if (lbl.includes("agree") || lbl.includes("understand") || lbl.includes("policy") || lbl.includes("confirm") || lbl.includes("acknowledge")) {
          result[id] = "Yes"; continue;
        }
        if (lbl.includes("hybrid") || lbl.includes("in-office") || lbl.includes("in office") || lbl.includes("on-site") || lbl.includes("onsite") || lbl.includes("days per week")) {
          result[id] = userContext.willingToWorkHybrid === "Yes" ? "Yes" : "No"; continue;
        }
        if (lbl.includes("export control") || lbl.includes("u.s. person") || lbl.includes("us person")) {
          result[id] = user.usPersonExportControl === "No" ? "No" : "Yes"; continue;
        }
      }

      // Common yes/no questions with safe deterministic answers
      if (type === "yesno") {
        if (lbl.includes("legally authorized") || lbl.includes("authorized to work")) {
          result[id] = user.workAuthorized === "No" ? "no" : "yes"; continue;
        }
        if (lbl.includes("work authorization") || lbl.includes("require authorization") || lbl.includes("require sponsorship") || lbl.includes("sponsorship") || lbl.includes("visa")) {
          result[id] = user.requiresSponsorship === "Yes" ? "yes" : "no"; continue;
        }
        if (lbl.includes("relative") || lbl.includes("family member") || lbl.includes("currently working for")) {
          result[id] = "no"; continue;
        }
        if (lbl.includes("agree") || lbl.includes("understand") || lbl.includes("policy") || lbl.includes("confirm") || lbl.includes("acknowledge")) {
          result[id] = "yes"; continue;
        }
        if (lbl.includes("hybrid") || lbl.includes("in-office") || lbl.includes("in office") || lbl.includes("can you meet") || lbl.includes("days per week") || lbl.includes("on-site") || lbl.includes("onsite")) {
          result[id] = userContext.willingToWorkHybrid === "Yes" ? "yes" : "no"; continue;
        }
        if (lbl.includes("relocat")) {
          result[id] = user.willingToRelocate === "Yes" ? "yes" : "no"; continue;
        }
        if (lbl.includes("conflict of interest") || lbl.includes("government official") || lbl.includes("previously worked") || lbl.includes("worked at") || lbl.includes("worked for") || lbl.includes("employed by")) {
          result[id] = "no"; continue;
        }
        if (lbl.includes("export control") || lbl.includes("u.s. person") || lbl.includes("us person")) {
          result[id] = user.usPersonExportControl === "No" ? "no" : "yes"; continue;
        }
        if (lbl.includes("sms") || lbl.includes("whatsapp") || lbl.includes("text message")) {
          result[id] = "yes"; continue; // texts are welcome, for everyone (derivedStatus FIXED_ANSWERS)
        }
      }

      // Select fields — deterministic answers
      if (type === "select") {
        if (lbl.includes("authorized to work") || lbl.includes("legally authorized")) {
          result[id] = user.workAuthorized === "No" ? "No" : "Yes"; continue;
        }
        if (lbl.includes("sponsorship") || lbl.includes("require sponsorship") || lbl.includes("immigration")) {
          result[id] = user.requiresSponsorship === "Yes" ? "Yes" : "No"; continue;
        }
        if (lbl.includes("export control") || lbl.includes("u.s. person") || lbl.includes("deemed export")) {
          result[id] = user.usPersonExportControl === "No" ? "No" : "Yes"; continue;
        }
        if (lbl.includes("relocat")) {
          result[id] = user.willingToRelocate === "Yes" ? "Yes" : "No"; continue;
        }
        if (lbl.includes("previously worked") || lbl.includes("worked at") || lbl.includes("employed by") || lbl.includes("worked for") || lbl.includes("history with")) {
          result[id] = "No"; continue;
        }
        if (lbl.includes("conflict of interest") || lbl.includes("government official")) {
          result[id] = "No"; continue;
        }
        if (lbl.includes("preferred office location") || lbl.includes("office location preference") || lbl.includes("office preference")) {
          result[id] = "__ALL__"; continue;
        }
        if (lbl.includes("in office") || lbl.includes("in-office") || lbl.includes("hybrid") || lbl.includes("onsite") || lbl.includes("on-site") || lbl.includes("days per week") || lbl.includes("can you meet") || lbl.includes("confirm you can")) {
          result[id] = userContext.willingToWorkHybrid === "Yes" ? "Yes" : "No"; continue;
        }
        if (lbl.includes("sms") || lbl.includes("whatsapp") || lbl.includes("text message")) {
          result[id] = "Yes"; continue;
        }
        if (lbl.includes("clearance")) {
          result[id] = user.clearanceStatus || "None"; continue;
        }
        if (lbl.includes("gender") || lbl.includes("pronoun")) {
          result[id] = userContext.eeoGender; continue;
        }
        if (lbl.includes("hispanic") || lbl.includes("ethnicity") || lbl.includes("race")) {
          result[id] = userContext.eeoEthnicity; continue;
        }
        if (lbl.includes("veteran")) {
          result[id] = userContext.eeoVeteran; continue;
        }
        if (lbl.includes("disability")) {
          result[id] = userContext.eeoDisability; continue;
        }
        if (lbl.includes("how did you hear") || lbl.includes("where did you") || lbl.includes("how did you find") || lbl.includes("how did you learn")) {
          result[id] = "LinkedIn"; continue;
        }
      }

      unknownFields.push(field);
    }

    // ── The AI for open-ended / custom fields ───────────────────────────────
    if (unknownFields.length > 0) {
      const fieldList = unknownFields
        .map((f) => {
          let line = `- ID: "${f.id}" | Label: "${f.label}" | Type: ${f.type} | Required: ${f.required}`;
          if (f.options?.length) line += ` | Options: ${f.options.map(o => o.label).join(" / ")}`;
          return line;
        })
        .join("\n");

      const errorSection = errorContext && Array.isArray(errorContext) && errorContext.length
        ? `\n\nIMPORTANT — Previous submit attempt failed with these validation errors:\n${errorContext.map(e => `  - ${e}`).join("\n")}\nYou MUST provide correct, non-empty answers for those specific fields.`
        : "";

      const prompt = `You are filling out a job application for "${jobTitle || "the advertised role"}" at "${companyName || "the hiring company"}".
Job location: ${jobLocationName || "Not specified"} (workplace type: ${jobWorkplaceType || "unspecified"}).${errorSection}

Candidate profile:
- Name: ${userContext.name}
- Current Title: ${userContext.currentTitle}
- Email: ${userContext.email}
- Phone: ${userContext.phone}
- Location: ${userContext.city}${userContext.region ? ", " + userContext.region : ""}, ${userContext.country}
- LinkedIn: ${userContext.linkedin}
- GitHub: ${userContext.github}
- Portfolio: ${userContext.portfolio}
- University: ${userContext.university}
- Current Company: ${userContext.currentCompany}
- Availability / Start Date: ${userContext.availability}
- Work Authorized (US): ${userContext.workAuthorized}
- Requires Visa Sponsorship: ${userContext.requiresSponsorship}
- Willing to Relocate: ${userContext.willingToRelocate}
- Security Clearance: ${userContext.clearanceStatus}
- Pronouns: ${userContext.pronouns}
- Summary: ${userContext.summary}
- Skills: ${userContext.skills}
- Recent Experience: ${userContext.experience}
- Education: ${userContext.education}

Rules:
- For yes/no or select fields: use the candidate profile above to answer accurately.
- For radio fields: you MUST return EXACTLY one of the option labels listed for that field (copy it verbatim, case-sensitive). Never invent a new value.
- For "how did you hear about us?" → "LinkedIn"
- For salary / compensation questions → "Open to discussion"
- For cover letter / essay / motivation fields → write 2–3 natural sentences from the candidate's summary and experience.
- Only ever refer to the hiring company by the exact name given above${companyName ? ` ("${companyName}")` : ""}; if no company name was given, write the answer without naming any company. NEVER mention a different company as the one being applied to.
- CRITICAL WRITING STYLE: You MUST write like a real human. DO NOT use em dashes. DO NOT use typical AI buzzwords, bullet points, or standard AI essay structures. It is highly encouraged to include minor, natural grammatical imperfections (like missing a comma or using casual phrasing) so it passes as human. The primary goal is to sound completely organic to maximize the chances of getting an interview callback.
- For "when can you start?" → use the availability field above.
- For unknown text fields → a brief, natural answer based on the profile.
- Omit fields where you have no basis to answer.

Return ONLY a valid JSON object: {"field_id": "answer"} — no explanation, no markdown.

Fields:
${fieldList}`;

      try {
        const client = requireAiClient();
        const completion = await client.chat.completions.create({
          model: FAST_MODEL,
          max_tokens: 500,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: prompt }],
        });
        const raw = completion.choices?.[0]?.message?.content?.trim() || "{}";
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) Object.assign(result, JSON.parse(jsonMatch[0]));
      } catch (e) {
        logger.warn("mapFormFields: the AI call failed:", e.message);
      }
    }

    logger.info(`mapFormFields: uid=${uid}, fields=${fields.length}, unknown=${unknownFields.length}`);
    return { ok: true, mappings: result };
  }
);

// Compute a full Greenhouse application (answers + cover letter + resume bytes)
// for the browser extension to fill. Reuses the tested answer engine.
/**
 * The person asked to fill a form they already submitted ("#jwforce" on the page): the application is computed in
 * full, as for a new one. Never for auto-apply. Without this the server answered only "already applied", and the
 * forced fill fell back to the old field-by-field path, which has no resume (Pelico, 2026-12-11).
 */
const forcedByPerson = (data) => data?.force === true && !data?.auto;

exports.prepareGreenhouseApplication = onCall(
  { ...HOT, region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 120, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireInvited(uid);
    const { token, id, auto = false } = request.data || {};
    if (!token || !id) throw new HttpsError("invalid-argument", "token and id are required.");
    // Never compute (or spend AI) for a form this person already submitted.
    const formKey = ledger.formKeyOf("greenhouse", token, id);
    const dup = await ledger.alreadyApplied(db, uid, formKey);
    if (dup.alreadyApplied && !forcedByPerson(request.data)) { logger.info(`prepareGreenhouseApplication: uid=${uid} ${formKey} already submitted ${dup.submittedAt}`); return { alreadyApplied: true, submittedAt: dup.submittedAt, formKey }; }
    let aiClient = null;
    try { aiClient = requireAiClient(); } catch (e) { logger.warn("prepareGreenhouseApplication: no AI client, free text will park:", e.message); }
    if (aiClient && !(await hasAiAccess(uid))) aiClient = null; // rules only: AI is off for this account
    const t0 = Date.now();
    const out = await prepareGreenhouseApplication(uid, String(token), String(id), { db, aiClient, model: FAST_MODEL, auto: !!auto, sharedJobs: db.collection("users").doc(ADMIN_UID).collection("jobs") });
    if (out.notEligible && auto) { logger.info(`prepareGreenhouseApplication: uid=${uid} ${formKey} not eligible: ${out.notEligible}`); return { ...out, formKey }; }
    logger.info(`prepareGreenhouseApplication: uid=${uid} token=${token} fields=${out.total} answered=${out.answered} ready=${out.ready} review=${out.review.length} ms=${Date.now() - t0}`);
    if (out.parked?.length) logger.info(`prepareGreenhouseApplication parked: ${out.parked.slice(0, 20).join(" | ")}`);
    return { ...out, formKey };
  }
);

// Compute a full Ashby application (answers + cover letter PDF + resume bytes)
// for the browser extension to fill. Same engine as Greenhouse; the content
// script sends the DOM-scraped fields as a fallback schema.
exports.prepareAshbyApplication = onCall(
  { ...HOT, region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 120, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireInvited(uid);
    const { org, id, domFields = [], jobTitle = "", companyName = "", jobLocationName = "", auto = false, revealed = [] } = request.data || {};
    if (!org || !id) throw new HttpsError("invalid-argument", "org and id are required.");
    const formKey = ledger.formKeyOf("ashby", org, id);
    const dup = await ledger.alreadyApplied(db, uid, formKey);
    if (dup.alreadyApplied && !forcedByPerson(request.data)) { logger.info(`prepareAshbyApplication: uid=${uid} ${formKey} already submitted ${dup.submittedAt}`); return { alreadyApplied: true, submittedAt: dup.submittedAt, formKey }; }
    let aiClient = null;
    try { aiClient = requireAiClient(); } catch (e) { logger.warn("prepareAshbyApplication: no AI client, free text will park:", e.message); }
    if (aiClient && !(await hasAiAccess(uid))) aiClient = null; // rules only: AI is off for this account
    const t0 = Date.now();
    const out = await prepareAshbyApplication(uid, String(org), String(id), { db, aiClient, model: FAST_MODEL, sharedJobs: db.collection("users").doc(ADMIN_UID).collection("jobs") }, {
      domFields: Array.isArray(domFields) ? domFields.slice(0, 80) : [], jobTitle, companyName, jobLocationName, auto: !!auto,
      revealed: Array.isArray(revealed) ? revealed.slice(0, 40).map(String) : [],
    });
    if (out.notEligible && auto) { logger.info(`prepareAshbyApplication: uid=${uid} ${formKey} not eligible: ${out.notEligible}`); return { ...out, formKey }; }
    logger.info(`prepareAshbyApplication: uid=${uid} org=${org} fields=${out.total} answered=${out.answered} ready=${out.ready} review=${out.review.length} schema=${out.schemaSource} ms=${Date.now() - t0}`);
    if (out.parked?.length) logger.info(`prepareAshbyApplication parked: ${out.parked.slice(0, 20).join(" | ")}`);
    return { ...out, formKey };
  }
);

// Compute a full Lever application for the browser extension. Lever's form is
// server-rendered HTML with no public schema, so the content script sends the
// scraped fields; the same engine answers them.
exports.prepareLeverApplication = onCall(
  { region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 120, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireInvited(uid);
    const { site, id, domFields = [], jobTitle = "", companyName = "", jobLocationName = "", eu = false } = request.data || {};
    if (!site || !id) throw new HttpsError("invalid-argument", "site and id are required.");
    if (!Array.isArray(domFields) || !domFields.length) throw new HttpsError("invalid-argument", "domFields (the scraped form) are required.");
    const formKey = ledger.formKeyOf("lever", site, id);
    const dup = await ledger.alreadyApplied(db, uid, formKey);
    if (dup.alreadyApplied && !forcedByPerson(request.data)) { logger.info(`prepareLeverApplication: uid=${uid} ${formKey} already submitted ${dup.submittedAt}`); return { alreadyApplied: true, submittedAt: dup.submittedAt, formKey }; }
    let aiClient = null;
    try { aiClient = requireAiClient(); } catch (e) { logger.warn("prepareLeverApplication: no AI client, free text will park:", e.message); }
    if (aiClient && !(await hasAiAccess(uid))) aiClient = null; // rules only: AI is off for this account
    const t0 = Date.now();
    const out = await prepareLeverApplication(uid, String(site), String(id), { db, aiClient, model: FAST_MODEL }, {
      domFields: domFields.slice(0, 120), jobTitle, companyName, jobLocationName, eu: eu === true,
    });
    logger.info(`prepareLeverApplication: uid=${uid} site=${site} fields=${out.total} filled=${out.answered} ready=${out.ready} review=${out.review.length} ms=${Date.now() - t0}`);
    if (out.parked?.length) logger.info(`prepareLeverApplication parked: ${out.parked.slice(0, 20).join(" | ")}`);
    return { ...out, formKey };
  }
);

// Every other board (Workday, iCIMS, SmartRecruiters, Workable, Taleo,
// SuccessFactors, Oracle, a company's own careers site, ...): the fields come
// scraped from the page by extension/lib/generic-dom.js, the posting from
// Workday's public API or the job JobWatch already holds. Same engine. An
// empty domFields still returns the resume and its history (Workday asks for
// them on later steps).
exports.prepareGenericApplication = onCall(
  { ...HOT, region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 120, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireInvited(uid);
    const { source = "web", applyUrl = "", formKey = "", externalId = "", domFields = [], jobTitle = "", companyName = "", jobLocationName = "", descriptionText = "" } = request.data || {};
    if (!applyUrl) throw new HttpsError("invalid-argument", "applyUrl is required.");
    if (!Array.isArray(domFields)) throw new HttpsError("invalid-argument", "domFields must be a list.");
    if (formKey) {
      const dup = await ledger.alreadyApplied(db, uid, String(formKey));
      if (dup.alreadyApplied && !forcedByPerson(request.data)) { logger.info(`prepareGenericApplication: uid=${uid} ${formKey} already submitted ${dup.submittedAt}`); return { alreadyApplied: true, submittedAt: dup.submittedAt, formKey }; }
    }
    let aiClient = null;
    try { aiClient = requireAiClient(); } catch (e) { logger.warn("prepareGenericApplication: no AI client, free text will park:", e.message); }
    if (aiClient && !(await hasAiAccess(uid))) aiClient = null; // rules only: AI is off for this account
    const t0 = Date.now();
    const out = await prepareGenericApplication(uid, { db, aiClient, model: FAST_MODEL, sharedJobs: db.collection("users").doc(ADMIN_UID).collection("jobs") }, {
      source: String(source).slice(0, 40), applyUrl: String(applyUrl).slice(0, 2000), externalId: String(externalId).slice(0, 200),
      domFields: domFields.slice(0, 150), jobTitle, companyName, jobLocationName, descriptionText: String(descriptionText).slice(0, 20000),
    });
    logger.info(`prepareGenericApplication: uid=${uid} source=${source} fields=${out.total} filled=${out.answered} ready=${out.ready} review=${out.review.length} ms=${Date.now() - t0}`);
    if (out.parked?.length) logger.info(`prepareGenericApplication parked: ${out.parked.slice(0, 20).join(" | ")}`);
    return { ...out, formKey };
  }
);

// ── Unattended auto-apply (extension) ───────────────────────────────────────
// The queue: every Ashby, Greenhouse, Lever, Workday, Rippling and Oracle job on this
// person's Jobs page not yet applied to (functions/lib/apply/autoApply.cjs).
/**
 * The queue from the application summaries (lib/appIndex.cjs), once it has proved itself: for its first
 * QUEUE_PARITY_RUNS calls the queue is built both ways and the one from the full records is used; a difference is
 * logged and the count starts again. After that many matches in a row, only the summaries are read (about 4,500
 * fewer reads a call). settings/preferences.queueFromIndex === false puts the old way back at once.
 */
const QUEUE_PARITY_RUNS = 30;
async function queueWithParity(uid, locationOk) {
  const build = (appsFrom) => buildAutoApplyQueue(db, uid, { adminUid: ADMIN_UID, locationOk, appsFrom });
  const ref = db.collection("users").doc(uid).collection("syncState").doc("queueParity");
  const [st, prefs] = await Promise.all([ref.get().then((d) => d.data() || {}).catch(() => ({})), db.collection("users").doc(uid).collection("settings").doc("preferences").get().then((d) => d.data() || {}).catch(() => ({}))]);
  if (prefs.queueFromIndex === false) return build("collection");
  if (st.switched === true) return build("index");
  // One after the other: the second reuses the first's scan of scored jobs.
  const old = await build("collection");
  const neu = await build("index");
  const key = (q) => q.map((j) => `${j.jobId}|${j.source}|${j.priority ? 1 : 0}|${j.backlog ? 1 : 0}`);
  const a = key(old), b = key(neu);
  const equal = a.length === b.length && a.every((x, i) => x === b[i]);
  if (equal) {
    const ok = (Number(st.ok) || 0) + 1;
    await ref.set({ ok, switched: ok >= QUEUE_PARITY_RUNS, ...(ok >= QUEUE_PARITY_RUNS ? { switchedAt: new Date().toISOString() } : {}), lastOkAt: new Date().toISOString() }, { merge: true }).catch(() => {});
    if (ok >= QUEUE_PARITY_RUNS) logger.info(`getAutoApplyQueue: uid=${uid} summaries matched the full records ${ok} times in a row; reading summaries only from now on`);
  } else {
    const A = new Set(a), B = new Set(b);
    const diff = { at: new Date().toISOString(), old: a.length, new: b.length, onlyOld: a.filter((x) => !B.has(x)).slice(0, 5), onlyNew: b.filter((x) => !A.has(x)).slice(0, 5), order: a.length === b.length && a.every((x) => B.has(x)) };
    await ref.set({ ok: 0, bad: admin.firestore.FieldValue.increment(1), lastDiff: diff }, { merge: true }).catch(() => {});
    logger.warn(`getAutoApplyQueue: uid=${uid} summaries differ from the full records: ${JSON.stringify(diff)}`);
  }
  return old;
}

exports.getAutoApplyQueue = onCall(
  { ...HOT, region: REGION, maxInstances: 5, memory: "512MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    // Invited, active accounts only: any Firebase Auth account could call this.
    if (!(await isMember(uid))) throw new HttpsError("permission-denied", "This account is not active.");
    const locationOk = (name, title) => jobMatchesLocationFilter({ title, locationTokens: extractLocationTokens(name) });
    const [built, userSnap] = await Promise.all([queueWithParity(uid, locationOk), db.collection("users").doc(uid).get()]);
    // Postings that closed are left out (asked of each board; a closed one is asked again an hour later before it is
    // dropped for good, and comes back when the board shows it updated): lib/apply/postingOpen.cjs.
    const queue = await require("./lib/apply/postingOpen.cjs").withoutClosed(db, uid, built).catch((e) => { logger.warn(`getAutoApplyQueue: the closed-posting check failed (${e.message})`); return built; });
    // When the person last added a saved answer: jobs that waited on them are retried after it.
    const at = userSnap.exists ? userSnap.data()?.answersUpdatedAt : null;
    const answersUpdatedAt = at?.toMillis ? at.toMillis() : (Date.parse(at) || 0);
    const st = queue.stats || {};
    const line = (k) => (st[k] ? `${k} ${st[k].applied}/${st[k].total} applied, ${st[k].left} left` : `${k} ?`);
    // The queue as the runner now has it, in its order, for the Applications page's Queue tab (one document, written
    // on each fetch: the page reads it instead of building the queue again).
    await db.collection("users").doc(uid).collection("syncState").doc("autoQueue").set({
      at: new Date().toISOString(), count: queue.length,
      items: queue.slice(0, 200).map((j) => ({
        jobId: String(j.jobId || ""), source: String(j.source || ""), title: String(j.title || "").slice(0, 200), companyName: String(j.companyName || "").slice(0, 120),
        locationName: String(j.locationName || "").slice(0, 160), applyUrl: String(j.applyUrl || "").slice(0, 500), score: typeof j.score === "number" ? j.score : -1, postedAt: Number(j.postedAt) || 0,
        ...(j.fresh ? { fresh: true } : {}), ...(j.priority ? { priority: true } : {}), ...(j.retryToken ? { retry: true } : {}), ...(j.backlog ? { backlog: true } : {}),
      })),
    }).catch((e) => logger.warn(`getAutoApplyQueue: the queue was not saved for the page (${e.message})`));
    logger.info(`getAutoApplyQueue: uid=${uid} queue=${queue.length} | ${line("ashby")} | ${line("greenhouse")} | ${line("lever")} | ${line("workday")} | ${line("rippling")} | ${line("oracle")} | closed ${JSON.stringify(st.closed || {})}`);
    return { queue, count: queue.length, answersUpdatedAt, stats: st };
  }
);

// The resume uploaded with an auto-applied (or Autofilled) application: the
// tailored resume for that job (generateTailoredResume, called as this user,
// cached per job and resume version), typeset in the person's LaTeX template
// and named "First_Last_Resume_Job_Title.pdf". Input { jobId } or
// { source, externalId } for a page opened outside the queue.
exports.tailoredResumeFile = onCall(
  // Makes the resume itself (it called exports.generateTailoredResume over HTTP: a second function to wake).
  { ...HOT, region: REGION, maxInstances: 5, memory: "1GiB", timeoutSeconds: 300, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireAiAccess(uid);
    let { jobId = "", source = "", externalId = "", applyUrl = "", title = "", companyName = "" } = request.data || {};
    const jobsCol = db.collection("users").doc(ADMIN_UID).collection("jobs");
    // An application's "Download resume" (asSent): the resume that application uploaded, as it was saved then, even
    // when the job has expired or the Profile has changed since. Without it a job no longer held was looked up under
    // a new "posting|" id and a new resume was written from today's Profile, with the default city (Tenon, 2026-12-11).
    if (request.data?.asSent === true || request.data?.asSent === "true") {
      const tailored = db.collection("users").doc(uid).collection("tailoredResumes");
      const saved = jobId ? await tailored.doc(String(jobId)).get() : null;
      if (saved?.exists && saved.data()?.resume) return tailoredResumePdf(uid, { jobId: String(jobId), saved: saved.data(), title: String(title || "") });
      // 484 applications have no job id: their resume is found by company and the posting's id in the job's id
      // (InterSystems, 2026-12-17: the job had expired and the posting closed, so nothing could be rebuilt).
      if (externalId && companyName) {
        const snap = await tailored.where("companyName", "==", String(companyName)).limit(300).get();
        const hit = snap.docs.filter((d) => d.data()?.resume && d.id.includes(String(externalId)))
          .sort((a, b) => (b.data().createdAt?.toMillis?.() || 0) - (a.data().createdAt?.toMillis?.() || 0))[0];
        if (hit) return tailoredResumePdf(uid, { jobId: hit.id, saved: hit.data(), title: String(title || "") });
      }
    }
    if (!jobId && externalId) {
      const want = source === "ashby" ? ["ashby", "ashbyhq"] : source ? [String(source).toLowerCase()] : null;
      const snap = await jobsCol.where("externalId", "==", String(externalId)).limit(5).get();
      const hit = snap.docs.find((d) => !want || want.includes(String(d.data()?.source || "").toLowerCase()));
      if (hit) jobId = hit.id;
    }
    // A job JobWatch no longer holds (records expire after a few days; the
    // Retrying jobs from Nov 2-4 stopped as "no tailored resume", 2026-11-13):
    // its title and description straight from the board, by its apply link.
    let posting = null;
    const held = jobId ? jobHeld(await jobsCol.doc(String(jobId)).get()) : false;
    if (!held && applyUrl) {
      posting = await postingFromUrl(String(applyUrl));
      if (posting && !posting.companyName) posting.companyName = String(companyName || "");
      // Ashby's posting gives no company name: the board's name in the link ("ocrolus" → "Ocrolus"). Without it the
      // resume prompt was told "the role at the company" (Ocrolus, 2026-12-31).
      if (posting && !posting.companyName) {
        const org = String(ledger.formKeyFromUrl(String(applyUrl))?.org || "");
        posting.companyName = org.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();
      }
      if (posting && !posting.title) posting.title = String(title || "");
      if (!posting?.description) posting = null;
      if (posting) jobId = `posting|${(ledger.formKeyFromUrl(String(applyUrl))?.formKey || String(applyUrl)).replace(/\//g, "_").slice(0, 300)}`;
    }
    if (!jobId || (!held && !posting)) {
      // Not held, and the board would not give the posting (Workday answers the server with a bot check): the resume
      // already written for this posting, when there is one. A retry of a job that had expired stopped three times
      // on "no tailored resume" with its resume of five days before still saved (Wolters Kluwer, 2026-12-28).
      const pid = String(externalId || ledger.formKeyFromUrl(String(applyUrl || ""))?.postingId || "").toLowerCase();
      if (pid.length >= 4 && companyName) {
        const snap = await db.collection("users").doc(uid).collection("tailoredResumes").where("companyName", "==", String(companyName)).limit(300).get();
        const own = new RegExp(`(^|\\|)${pid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(_|$)`);
        const hit = snap.docs.filter((d) => d.data()?.resume && own.test(d.id.toLowerCase()))
          .sort((a, b) => (b.data().createdAt?.toMillis?.() || 0) - (a.data().createdAt?.toMillis?.() || 0))[0];
        if (hit) return tailoredResumePdf(uid, { jobId: hit.id, saved: hit.data(), title: String(title || "") });
      }
      throw new HttpsError("not-found", "This job is not in JobWatch, so it has no tailored resume.");
    }
    return tailoredResumePdf(uid, { jobId: String(jobId), posting });
  }
);

/**
 * The tailored resume of a job as the PDF auto-apply uploads: the resume (made or cached, makeTailoredResume), typeset.
 * The PDF is kept with a fingerprint of its LaTeX (users/{uid}/tailoredResumePdfs/{jobId}, cleared after 3 days), so
 * a second request for the same resume, same contact details and same city is two reads instead of a compile.
 */
async function tailoredResumePdf(uid, { jobId, posting = null, saved = null, title = "" }) {
  const t0 = Date.now();
  // saved: a stored tailored resume, typeset exactly as stored (tailoredResumeFile asSent).
  const made = saved ? { resume: saved.resume, cached: true } : await makeTailoredResume(uid, { jobId, ...(posting ? { posting } : {}) });
  const resume = made?.resume;
  if (!resume) throw new HttpsError("internal", "Tailored resume failed: no resume was returned.");
  const jobsCol = db.collection("users").doc(ADMIN_UID).collection("jobs");
  const pdfRef = db.collection("users").doc(uid).collection("tailoredResumePdfs").doc(String(jobId));
  const [userSnap, jobSnap, heldSnap] = await Promise.all([db.collection("users").doc(uid).get(), jobsCol.doc(String(jobId)).get(), pdfRef.get().catch(() => null)]);
  const u = userSnap.exists ? userSnap.data() : {};
  const job = jobHeld(jobSnap) ? jobSnap.data() : (posting || {});
  // Same contact block as the web app's downloads (src/lib/resumeDownloads.ts contactFromUser).
  const contact = { name: u.fullName || `${u.firstName || ""} ${u.lastName || ""}`.trim(), location: u.city || "", phone: u.phone || "", email: u.email || "", github: u.github || "", linkedin: u.linkedin || "" };
  const { buildResumeLatex } = await import("./lib/resumeLatex.mjs");
  const tex = buildResumeLatex(resume, contact);
  try { validateResumeTex(tex); } catch (err) { throw new HttpsError("internal", err.message); }
  const hash = require("node:crypto").createHash("sha256").update(tex).digest("hex");
  const held = heldSnap?.exists ? heldSnap.data() : null;
  let pdf = held?.hash === hash && held.pdf ? Buffer.from(held.pdf) : null;
  const pdfCached = !!pdf;
  if (!pdf) {
    if (!(await tectonicAvailable())) throw new HttpsError("unavailable", "The LaTeX compiler is not available on the server.");
    ({ pdf } = await compileResumeTex(tex));
    await pdfRef.set({ hash, pdf, bytes: pdf.length, at: admin.firestore.Timestamp.now() }).catch((err) => logger.warn(`tailoredResumePdf: the PDF was not kept (${err?.message || err})`));
  }
  const fileName = autoResumeFileName(contact.name || resume.header?.name, job.title || saved?.jobTitle || title || "");
  logger.info(`tailoredResumePdf: uid=${uid} job=${jobId} ${fileName} ${pdf.length} bytes resumeCached=${!!made.cached} pdfCached=${pdfCached} ${Date.now() - t0} ms`);
  return { jobId: String(jobId), fileName, pdfBase64: pdf.toString("base64"), bytes: pdf.length };
}

/**
 * The head start. A job that scores at or above the person's auto-apply minimum gets its tailored resume and PDF made
 * at once (users/{uid}/resumeWarm/{id} = { jobId, at }, written with the apply signal), while the extension is still
 * learning of the job and opening its form: the form waited about 18 s for the resume (2026-12-10), most of what stood
 * between opening a form and filling it. Applications are unchanged; a resume no application asks for is the cost.
 */
exports.warmTailoredResume = onDocumentCreated(
  { ...HOT, document: "users/{uid}/resumeWarm/{id}", region: REGION, memory: "1GiB", timeoutSeconds: 180, maxInstances: 5, retry: false, secrets: [OPENAI_API_KEY, ANTHROPIC_API_KEY] },
  async (event) => {
    const { uid } = event.params;
    const jobId = String(event.data?.data()?.jobId || "");
    try {
      if (!jobId) return;
      await requireAiAccess(uid);
      await tailoredResumePdf(uid, { jobId });
    } catch (err) {
      logger.warn(`warmTailoredResume: ${uid} ${jobId}: ${err?.message || err}`);
    } finally {
      await event.data?.ref.delete().catch(() => {});
    }
  }
);

/** Ask for the head start of these jobs (at most 5 a batch; an id is a document, so the same job is asked once). */
async function queueResumeWarm(uid, jobIds) {
  const col = db.collection("users").doc(uid).collection("resumeWarm");
  await Promise.all(jobIds.slice(0, 5).map((jobId) =>
    col.doc(String(jobId).replace(/\//g, "_").slice(0, 400)).create({ jobId: String(jobId), at: Date.now() }).catch(() => {})));
}

// A required field the fill could not finish: the extension sends its HTML
// (controls tagged data-jw-ref) and Claude returns the steps to complete it
// from the person's profile, or says what is missing (lib/apply/rescue.cjs).
exports.rescueField = onCall(
  { ...HOT, region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 90, secrets: [ANTHROPIC_API_KEY] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireAiAccess(uid);
    const d = request.data || {};
    if (!d.question || !d.html) throw new HttpsError("invalid-argument", "question and html are required.");
    const key = (ANTHROPIC_API_KEY.value() || process.env.ANTHROPIC_API_KEY || "").trim();
    if (!/^sk-ant-/.test(key)) throw new HttpsError("failed-precondition", "The Anthropic key is not configured.");
    if (!Anthropic) Anthropic = require("@anthropic-ai/sdk");
    const [userSnap, resumeSnap] = await Promise.all([
      db.collection("users").doc(uid).get(),
      db.collection("users").doc(uid).collection("resume").doc("profile").get(),
    ]);
    const t0 = Date.now();
    const plan = await rescueFieldPlan({ anthropic: new Anthropic({ apiKey: key, maxRetries: 2 }), model: RESCUE_MODEL }, d,
      withDerivedStatus(userSnap.exists ? userSnap.data() : {}), applicationResume(userSnap.data() || {}, resumeSnap.exists ? resumeSnap.data() : {}));
    logger.info(`rescueField: uid=${uid} round=${d.round || 1} q="${String(d.question).slice(0, 80)}" steps=${plan.steps.length} done=${plan.done} cannot="${plan.cannot}" ms=${Date.now() - t0}`);
    return plan;
  }
);

// Applications > "Copy job description" (2026-12-09): the posting read again from its board and cut by
// lib/jdExtract.cjs with the company's saved profile, so the copy matches the posting as it is now (headings
// included); the saved job is corrected with it. A board JobWatch cannot read again, or a closed posting: the saved text.
exports.freshJobText = onCall(
  { region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 60, invoker: "public" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireInvited(uid);
    const jobId = String(request.data?.jobId || "");
    if (!jobId) throw new HttpsError("invalid-argument", "jobId is required.");
    const ref = db.collection("users").doc(ADMIN_UID).collection("jobs").doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError("not-found", "This job is no longer saved in JobWatch.");
    const job = snap.data();
    const saved = { jd: job.jd || null, pay: job.pay || null, jdEligibility: job.jdEligibility || [], fresh: false };
    try {
      const feedId = job.companyKey;
      const feed = feedId ? (await db.collection("users").doc(ADMIN_UID).collection("feeds").doc(feedId).get()).data() : null;
      const slug = require("./lib/apply/autoApply.cjs").feedSlug(feed?.url || "");
      const src = String(job.source || "").toLowerCase(), ext = String(job.externalId || "").split("_")[0];
      let parts = null, apiPay = null;
      if (src === "greenhouse" && slug?.source === "greenhouse") {
        const j = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${slug.slug}/jobs/${encodeURIComponent(ext)}`);
        if (j?.content) parts = descPartsOf(j, "greenhouse");
      } else if (src.includes("ashby") && slug?.source === "ashby") {
        const j = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug.slug)}?includeCompensation=true`);
        const p = (j?.jobs || []).find((x) => x.id === ext);
        if (p) { parts = descPartsOf(p, "ashbyhq"); apiPay = p.compensation?.compensationTierSummary || p.compensation?.scrapeableCompensationSalarySummary || null; }
      } else if (src === "lever" && slug?.source === "lever") {
        const p = await fetchJson(`https://api${slug.eu ? ".eu" : ""}.lever.co/v0/postings/${encodeURIComponent(slug.slug)}/${encodeURIComponent(ext)}?mode=json`);
        if (p?.id) parts = descPartsOf({ list: p }, "lever");
      }
      if (!parts || !parts.some((x) => x?.html)) return saved;
      const prof = feedId ? await db.collection("users").doc(ADMIN_UID).collection("jdProfiles").doc(feedId).get() : null;
      const state = jdExtract.loadState(prof?.exists ? prof.data() : null);
      const r = jdExtract.structure({ title: job.title, parts: parts.filter((x) => x && x.html), apiPay }, state);
      if (!r.fields?.jd) return saved;
      const { jd, pay, jdEligibility } = r.fields;
      await ref.set({ jd, pay, jdEligibility }, { merge: true }).catch(() => {});
      return { jd, pay, jdEligibility, fresh: true };
    } catch (err) {
      logger.warn(`freshJobText ${jobId}: ${err?.message || err}`);
      return saved;
    }
  }
);

// The whole filled form, right before Submit: Claude lists the answers that
// are wrong (a code in a question box, an empty signing date, a follow-up
// that contradicts the answer before it); the extension fixes each one with
// the AI rescue before pressing Submit (lib/apply/review.cjs).
exports.reviewApplication = onCall(
  { ...HOT, region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 90, secrets: [ANTHROPIC_API_KEY] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Login required.");
    await requireAiAccess(uid);
    const d = request.data || {};
    if (!Array.isArray(d.items)) throw new HttpsError("invalid-argument", "items is required.");
    const key = (ANTHROPIC_API_KEY.value() || process.env.ANTHROPIC_API_KEY || "").trim();
    if (!/^sk-ant-/.test(key)) throw new HttpsError("failed-precondition", "The Anthropic key is not configured.");
    if (!Anthropic) Anthropic = require("@anthropic-ai/sdk");
    const [userSnap, resumeSnap] = await Promise.all([
      db.collection("users").doc(uid).get(),
      db.collection("users").doc(uid).collection("resume").doc("profile").get(),
    ]);
    const t0 = Date.now();
    const r = await reviewForm({ anthropic: new Anthropic({ apiKey: key, maxRetries: 2 }), model: REVIEW_MODEL }, d,
      withDerivedStatus(userSnap.exists ? userSnap.data() : {}), applicationResume(userSnap.data() || {}, resumeSnap.exists ? resumeSnap.data() : {}));
    logger.info(`reviewApplication: uid=${uid} company="${String(d.companyName || "").slice(0, 60)}" items=${d.items.length} issues=${r.issues.length} ${r.issues.map((i) => `[${i.severity}] ${i.question.slice(0, 50)}: ${i.problem.slice(0, 80)}`).join(" | ")} ms=${Date.now() - t0}`);
    return r;
  }
);

// Every part of an application attempt (lib/apply/appRecords.cjs): the
// extension's journal of the tab and a snapshot of the page, gzipped into
// applicationRecords/{uid}/ in Storage and linked from the application.
const appRecords = require("./lib/apply/appRecords.cjs");
exports.saveApplicationRecord = onCall({ region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 60 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Login required.");
  await requireInvited(uid);
  try {
    const r = await appRecords.saveRecord({ db, bucket: storageBucket, FieldValue: admin.firestore.FieldValue }, uid, request.data?.record);
    logger.info(`saveApplicationRecord: uid=${uid} ${r.path} linked=${r.linked} bytes=${r.bytes}`);
    return r;
  } catch (e) {
    throw new HttpsError("invalid-argument", String(e?.message || e).slice(0, 200));
  }
});

// The application ledger: every form the extension touches is recorded, one
// document per form (users/{uid}/applications/{formKey}), through events
// start -> filled -> submitted (or error / dismiss). A "start" on a form that
// was already submitted returns duplicate=true and writes nothing, which is
// how the extension refuses to apply twice.
/** The held job for an application: by its id, else by the board's posting id. null when JobWatch no longer holds it. */
/** Give an application its company and title when it has none: from the held job, else from the posting. */
async function nameApplication(uid, docId, { jobId = "", source = "", postingId = "", applyUrl = "" } = {}) {
  const ref = db.collection("users").doc(uid).collection("applications").doc(docId);
  const a = (await ref.get()).data() || {};
  if (a.companyName && a.jobTitle) return null;
  let found = null;
  const held = await heldJobFor(a.jobId || jobId, a.source || source, a.postingId || postingId);
  if (held) found = { companyName: held.data().companyName || "", jobTitle: held.data().title || "", jobId: held.id };
  if (!found?.companyName || !found?.jobTitle) {
    const p = await postingFromUrl(String(a.jobUrl || applyUrl || "")).catch(() => null);
    if (p) found = { ...(found || {}), companyName: found?.companyName || p.companyName || "", jobTitle: found?.jobTitle || p.title || "" };
  }
  if (!found) return null;
  const patch = {};
  if (!a.companyName && found.companyName) patch.companyName = String(found.companyName).slice(0, 200);
  if (!a.jobTitle && found.jobTitle) patch.jobTitle = String(found.jobTitle).slice(0, 300);
  if (!a.jobId && found.jobId) patch.jobId = found.jobId;
  const rk = ledger.roleKeyOf(patch.companyName || a.companyName, patch.jobTitle || a.jobTitle);
  if (rk && rk !== a.roleKey) patch.roleKey = rk;
  if (!Object.keys(patch).length) return null;
  await ref.set(patch, { merge: true });
  return patch;
}

async function heldJobFor(jobId, source, postingId) {
  const jobs = db.collection("users").doc(ADMIN_UID).collection("jobs");
  if (jobId) { const snap = await jobs.doc(String(jobId)).get(); if (snap.exists) return snap; }
  if (!postingId) return null;
  const want = String(source || "").toLowerCase() === "ashby" ? ["ashby", "ashbyhq"] : [String(source || "").toLowerCase()];
  const snap = await jobs.where("externalId", "==", String(postingId)).limit(5).get();
  return snap.docs.find((x) => want.includes(String(x.data()?.source || "").toLowerCase())) || null;
}

/**
 * When a held job was posted, for the Applications page: { postedAt } (ISO),
 * the board's first date or when JobWatch first saw it, whichever is earlier.
 * Workday gives only the day ("Posted Today"): { postedAt: that day at UTC
 * midnight, postedDayOnly: true }, so the page says it as Workday does.
 */
function jobPosted(j) {
  if (!j) return null;
  const iso = String(j.sourceUpdatedIso || "");
  if (String(j.source || "").toLowerCase() === "workday" && /T00:00:00(\.000)?Z$/.test(iso)) return { postedAt: iso, postedDayOnly: true };
  const ms = (v) => (v?.toMillis ? v.toMillis() : Date.parse(v) || 0);
  const t = Math.min(...[ms(j.firstSourceUpdatedTs) || ms(j.sourceUpdatedTs), ms(j.firstSeenAt)].filter((x) => x > 0));
  return Number.isFinite(t) ? { postedAt: new Date(t).toISOString() } : null;
}

/** Fill an application's "Job posted" when it has none: the held job, else the board (lib/apply/boardPosted.cjs). */
async function fillPostedAt(uid, docId, { jobId, source, org, postingId, jobUrl }) {
  const appRef = db.collection("users").doc(uid).collection("applications").doc(docId);
  const app = (await appRef.get()).data() || {};
  if (app.postedAt) return null;
  const snap = await heldJobFor(jobId || app.jobId, source || app.source, postingId || app.postingId);
  let p = snap ? jobPosted(snap.data()) : null;
  let from = "held";
  if (!p) {
    const { postedFromBoard } = require("./lib/apply/boardPosted.cjs");
    p = await postedFromBoard({ source: source || app.source, org: org || app.org, postingId: postingId || app.postingId, jobUrl: jobUrl || app.jobUrl || "" });
    from = "board";
  }
  if (!p) return null;
  await appRef.set({ ...p, postedFrom: from }, { merge: true });
  return p;
}

exports.recordApplication = onCall({ ...HOT, region: REGION, maxInstances: 10 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Login required.");
  await requireInvited(uid);
  const d = request.data || {};
  const event = String(d.event || "");
  if (!["start", "filled", "submitted", "error", "dismiss"].includes(event)) throw new HttpsError("invalid-argument", "event must be start|filled|submitted|error|dismiss.");
  let formKey = d.formKey ? String(d.formKey) : "";
  let { source, org, postingId } = d;
  if (!formKey) {
    const k = ledger.formKeyFromUrl(d.applyUrl);
    if (!k) throw new HttpsError("invalid-argument", "formKey or a recognizable applyUrl is required.");
    ({ formKey, source, org, postingId } = k);
  }
  try {
    const r = await ledger.recordEvent(db, uid, { ...d, event, formKey, source, org, postingId });
    // When the job was posted, for the Applications page: from the job JobWatch
    // holds (it expires after a few days, so it is copied once, at the start).
    // Submitted without the job's id (a page opened outside the queue, or a
    // queued job whose id did not reach the extension: Scale AI, 2026-12-08,
    // stayed on the Jobs page after its submit): the job by its posting id is
    // marked applied, and the record keeps that id.
    if (event === "submitted" && !d.jobId && postingId && r.docId && !r.duplicate) {
      await (async () => {
        const appRef = db.collection("users").doc(uid).collection("applications").doc(r.docId);
        if ((await appRef.get()).data()?.jobId) return;
        const hit = await heldJobFor("", source, postingId);
        if (!hit) return;
        const at = new Date().toISOString();
        await Promise.all([
          appRef.set({ jobId: hit.id }, { merge: true }),
          db.collection("users").doc(uid).collection("jobs").doc(hit.id).set({ autoApplied: true, appliedAt: at }, { merge: true }),
        ]);
      })().catch((e) => logger.warn("recordApplication job link:", e.message));
    }
    // A record with no company or title: its first event was the confirmation page alone (a form the person filled
    // and submitted by hand; the page says who and what nowhere the extension reads). They come from the job
    // JobWatch holds, else from the posting itself ("Untitled role" under a board's slug, Pave, 2026-12-11).
    if (r.docId && !r.duplicate && (event === "submitted" || event === "start")) {
      await nameApplication(uid, r.docId, { jobId: d.jobId, source, postingId, applyUrl: d.applyUrl || d.jobUrl || "" })
        .catch((e) => logger.warn("recordApplication names:", e.message));
    }
    // When the job was posted: from the job JobWatch holds, else asked of the board (a page opened from LinkedIn or a
    // company site, or a job whose saved copy expired: 3,183 submitted applications showed none, 2026-12-10). Tried
    // at the start and again at the submit, until the record has it.
    if ((event === "start" || event === "submitted") && r.docId && !r.duplicate) {
      await fillPostedAt(uid, r.docId, { jobId: d.jobId, source, org, postingId, jobUrl: d.applyUrl || d.jobUrl || "" })
        .catch((e) => logger.warn("recordApplication postedAt:", e.message));
    }
    // Why a form needed the person, and how its resume went: labels and the
    // page's own messages only, never the answers.
    const needs = Array.isArray(d.needsAttention) ? d.needsAttention.slice(0, 8).map((n) => `${String(n?.label || "").slice(0, 60)}: ${String(n?.note || "").slice(0, 100)}`) : [];
    // The content scripts put their resume trace in `reasons` ("trace: ..."), which the background forwards.
    const trace = (Array.isArray(d.reasons) ? d.reasons : []).filter((t) => /^trace:/.test(String(t))).slice(0, 12).map((t) => String(t).slice(6, 166).trim());
    logger.info(`recordApplication: uid=${uid} ${event} ${formKey} -> ${r.status}${r.duplicate ? " (duplicate)" : ""} attempts=${r.attempts ?? ""}${d.extensionVersion ? ` ext=${String(d.extensionVersion).slice(0, 12)}` : ""}${needs.length ? ` needs=${JSON.stringify(needs)}` : ""}${trace.length ? ` trace=${JSON.stringify(trace)}` : ""}`);
    return r;
  } catch (e) {
    logger.error("recordApplication failed", e);
    throw new HttpsError("internal", e.message);
  }
});

/**
 * compileResumePdf — typeset a resume's LaTeX (the same .tex the web app
 * offers for Overleaf) with Tectonic and return the PDF, so the downloaded
 * PDF is the real document in the user's template. The engine and its
 * resource cache are installed at build time (scripts/setup-tectonic.cjs).
 * Input: { tex }. Output: { pdfBase64, bytes }.
 */
exports.compileResumePdf = onCall(
  // invoker: public — the callable checks the Firebase ID token itself; without
  // this, Cloud Run rejects browser calls with a 401 before the code runs.
  { region: REGION, timeoutSeconds: 120, memory: "1GiB", maxInstances: 5, invoker: "public" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "You must be logged in to download a resume.");
    await requireInvited(uid);
    const sessionToken = request.rawRequest?.headers?.["x-session-token"];
    if (sessionToken) {
      const userSnap = await db.collection("users").doc(uid).get();
      if (userSnap.exists && !sessionTokenLive(userSnap.data(), sessionToken)) {
        throw new HttpsError("unauthenticated", "Session expired. You have been signed out because another login was detected.");
      }
    }
    const { tex } = request.data || {};
    try {
      validateResumeTex(tex);
    } catch (err) {
      throw new HttpsError("invalid-argument", err.message);
    }
    if (!(await tectonicAvailable())) {
      // What the build left behind, so a missing engine can be diagnosed from the logs.
      const fsp = require("node:fs/promises");
      const ls = async (d) => fsp.readdir(d).then((x) => x.join(",")).catch((e) => `(${e.code})`);
      logger.error(`compileResumePdf: tectonic is not installed (did the gcp-build step run?) dir=${__dirname} files=[${await ls(__dirname)}] .tectonic=[${await ls(`${__dirname}/.tectonic`)}] bin=[${await ls(`${__dirname}/.tectonic/bin`)}] env.GOOGLE_NODE_RUN_SCRIPTS=${process.env.GOOGLE_NODE_RUN_SCRIPTS}`);
      throw new HttpsError("unavailable", "The LaTeX compiler is not available on the server.");
    }
    const startedAt = Date.now();
    try {
      const { pdf } = await compileResumeTex(tex);
      logger.info(`compileResumePdf: uid=${uid} ${tex.length} chars → ${pdf.length} bytes in ${Date.now() - startedAt} ms`);
      return { pdfBase64: pdf.toString("base64"), bytes: pdf.length };
    } catch (err) {
      logger.error(`compileResumePdf failed for uid=${uid}: ${err?.message}`);
      throw new HttpsError("internal", `LaTeX compile failed: ${String(err?.message || err).slice(0, 300)}`);
    }
  }
);

exports.getAdminUsersList = onCall({ region: REGION, maxInstances: 3, enforceAppCheck: false }, async (request) => {
  if (!request.auth || request.auth.uid !== "7Tojjo8l5PZIYctPmdwncf7PC133") {
    throw new HttpsError("permission-denied", "Only the admin can fetch the users list.");
  }

  try {
    let pageToken;
    const authUsers = new Map();
    do {
      const listUsersResult = await admin.auth().listUsers(1000, pageToken);
      listUsersResult.users.forEach((userRecord) => {
        authUsers.set(userRecord.uid, {
          email: userRecord.email || null,
          displayName: userRecord.displayName || null,
          creationTime: userRecord.metadata.creationTime,
          lastSignInTime: userRecord.metadata.lastSignInTime
        });
      });
      pageToken = listUsersResult.pageToken;
    } while (pageToken);

    const usersSnap = await db.collection("users").get();
    const firestoreUsers = new Map();
    usersSnap.docs.forEach(doc => {
      firestoreUsers.set(doc.id, doc.data());
    });

    const merged = [];
    authUsers.forEach((authData, uid) => {
      const fsData = firestoreUsers.get(uid) || {};
      merged.push({
        id: uid,
        email: authData.email || fsData.email || null,
        fullName: authData.displayName || fsData.fullName || null,
        aiAccess: fsData.aiAccess === true, // the server gates need === true; no field means off
        lastFetchAt: fsData.lastFetchAt ? fsData.lastFetchAt.toMillis() : null,
        createdAt: fsData.createdAt ? fsData.createdAt.toMillis() : new Date(authData.creationTime).getTime(),
        lastSignInTime: authData.lastSignInTime ? new Date(authData.lastSignInTime).getTime() : null,
      });
    });

    return { users: merged.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) };
  } catch (err) {
    logger.error("getAdminUsersList error", err);
    throw new HttpsError("internal", "Failed to fetch users list.");
  }
});

/**
 * =====================================================================================
 * DAILY AGGREGATION RECONCILIATION
 * Runs at 3am PT daily. Reads all jobs, rebuilds mapClusters + companyStats.
 * =====================================================================================
 */
const { rebuildAggregations } = require("./lib/aggregations.cjs");

// Every application that stopped is looked at every 30 minutes and ends in one
// place: dismissed with its reason (closed, not eligible, below the score,
// submitted elsewhere), retried ahead of new jobs, or left in Needs
// attention only when the person alone can finish it (lib/apply/sweep.cjs).
/**
 * Retry on the Applications page: this application is tried again now, ahead of new jobs. The person's way to help
 * an application the automatic tries could not finish (it is tried by itself 10 to 15 minutes after it stops, up to
 * three times; after that it waits here).
 */
/**
 * The extension's push subscription (lib/extPush.cjs): kept for the person, and answered with a "hello" push, so
 * the extension knows its pushes arrive before it stops reading the apply signal every second.
 */
exports.registerExtensionPush = onCall({ region: REGION, maxInstances: 5, secrets: [JW_PUSH_VAPID_PRIVATE] }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Login required.");
  await requireInvited(uid);
  const extPush = require("./lib/extPush.cjs");
  const sub = extPush.cleanSubscription(request.data?.subscription);
  if (!sub) throw new HttpsError("invalid-argument", "Not a push subscription.");
  const ref = db.collection("users").doc(uid).collection("syncState").doc("extPush");
  const now = Date.now();
  await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data()?.subs || [];
    tx.set(ref, { subs: extPush.withSubscription(cur, sub, now), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  });
  let privateKey = "";
  try { privateKey = JW_PUSH_VAPID_PRIVATE.value(); } catch { /* not set yet */ }
  const r = await extPush.pushToExtension(uid, { type: "hello" }, { db, privateKey, log: (...a) => logger.warn("extension push:", ...a) });
  logger.info(`registerExtensionPush: uid=${uid} hello sent=${r.sent}`);
  return { ok: true, publicKey: extPush.PUBLIC_KEY, hello: r.sent > 0 };
});

exports.retryApplication = onCall({ region: REGION, maxInstances: 5, secrets: [JW_PUSH_VAPID_PRIVATE] }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Login required.");
  if (!(await isMember(uid))) throw new HttpsError("permission-denied", "This account is not active.");
  const id = String(request.data?.id || "");
  if (!id) throw new HttpsError("invalid-argument", "Missing application.");
  const r = await retryApplicationNow({ db, uid, id });
  if (!r.ok) throw new HttpsError(r.why === "not found" ? "not-found" : "failed-precondition", `This application cannot be retried: ${r.why}.`);
  // The extension watches this document: it fetches its queue within a second and finds the retry first.
  await moveApplySignal(uid, {}, "retry");
  logger.info(`retryApplication: uid=${uid} ${id}`);
  return { ok: true };
});

exports.sweepApplications = onSchedule(
  // 2026-12-11: every 5 minutes (it was every 30): a stopped application is tried again 10 to 15 minutes after it
  // stopped (lib/apply/sweep.cjs SETTLE_MS). It reads the application summaries, not every record.
  { region: REGION, schedule: "every 5 minutes", timeZone: "America/Los_Angeles", timeoutSeconds: 540, memory: "512MiB", maxInstances: 1, secrets: [JW_PUSH_VAPID_PRIVATE] },
  async () => {
    // The posting dates below are asked of the boards twice an hour, as before, not on every run.
    const datesNow = new Date().getMinutes() % 30 < 5;
    // Every account that auto-applies, not only the admin's (Riti, 2026-11-13).
    const users = (await db.collection("users").select().get()).docs.map((d) => d.id);
    for (const uid of users) {
      const t0 = Date.now();
      try {
        const any = await db.collection("users").doc(uid).collection("applications").limit(1).get();
        if (any.empty) continue;
        const r = await sweepStopped({ db, uid, adminUid: ADMIN_UID });
        if (r.checked || r.writes) logger.info(`sweepApplications: uid=${uid} checked=${r.checked} writes=${r.writes} min=${r.minScore} ${JSON.stringify(r.outcomes)} ms=${Date.now() - t0}`);
        // A retry just marked: the extension hears of it at once (it watches the apply signal), not at its next look.
        if (r.outcomes?.retry > 0) await moveApplySignal(uid, {}, "retry");
        if (!datesNow) continue;
        // "Job posted" for submissions of the last 3 days still without it (the board did not answer at the submit).
        const since = new Date(Date.now() - 3 * 86400000).toISOString();
        const recent = await db.collection("users").doc(uid).collection("applications").where("submittedAt", ">=", since).select("postedAt", "status", "postedTries").get();
        const todo = recent.docs.filter((x) => x.get("status") === "submitted" && !x.get("postedAt") && (Number(x.get("postedTries")) || 0) < 6).slice(0, 40);
        let filled = 0;
        for (const x of todo) {
          const p = await fillPostedAt(uid, x.id, {}).catch(() => null);
          if (p) filled += 1; else await x.ref.set({ postedTries: admin.firestore.FieldValue.increment(1) }, { merge: true });
        }
        if (todo.length) logger.info(`sweepApplications: uid=${uid} job posted filled ${filled}/${todo.length}`);
      } catch (e) { logger.error(`sweepApplications: uid=${uid}: ${e.message}`); }
    }
  }
);

// The Applications page's tab counts for the extension's popup, so the two
// always agree (the popup kept its own counts: "120 ready" with none on the page).
/**
 * Workday from the person's Chrome (extension background.js readWorkday). Workday
 * refuses the sync's server-side client (429 on nearly every call from 2026-11-15)
 * but serves a real browser, the way its own careers pages load. Admin only (the
 * feeds are the admin's; other users get the jobs through scoring).
 *   { action: "plan" } -> { tenants: [{ feedId, apiBase }] }, the longest unread first
 *   { action: "ingest", feedId, page, details? } -> { need: [externalPath] } while details
 *     are missing, else { found }; new postings go to users/{uid}/workdayInbox for the sync.
 */
const WORKDAY_BROWSER_ROUND_MS = 5 * 60 * 1000; // a round's length when the extension does not say (it asks every minute)

// The admin's job types for the Workday rates, remembered 10 minutes per instance.
let _wdTargets = { at: 0, v: null };
async function workdayTargets(uid) {
  if (_wdTargets.v && Date.now() - _wdTargets.at < 10 * 60 * 1000) return _wdTargets.v;
  const [pSnap, prefSnap] = await Promise.all([
    db.collection("users").doc(uid).collection("resume").doc("profile").get(),
    db.collection("users").doc(uid).collection("settings").doc("preferences").get(),
  ]);
  _wdTargets = { at: Date.now(), v: jobTypesFor(pSnap.exists ? pSnap.data() : {}, prefSnap.data() || {}) };
  return _wdTargets.v;
}
// Pages of a tenant's newest postings Chrome may send in one ingest (5 x 20).
const WORKDAY_BROWSER_MAX_PAGES = 5;
exports.workdayReader = onCall({ region: REGION, maxInstances: 10, memory: "512MiB", timeoutSeconds: 60 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Login required.");
  if (uid !== ADMIN_UID) return { tenants: [] };
  const data = request.data || {};
  const wdRef = db.collection("users").doc(uid).collection("syncState").doc("workday");
  if (data.action === "plan") {
    const [feeds, st] = await Promise.all([loadActiveFeeds(uid), wdRef.get()]);
    const state = pipeline.parseWorkdayState(st.data()?.json);
    const tenants = feeds
      .filter((f) => String(f.source || "").toLowerCase() === "workday")
      .map((f) => ({ feedId: f.id, parsed: parseWorkdayFeedUrl(f.url) }))
      .filter((t) => t.parsed);
    const nowMs = Date.now();
    // Once: each tenant's starting rate from the person's applications (as for Greenhouse).
    if (st.data()?.seeded !== true) {
      try {
        const apps = await db.collection("users").doc(uid).collection("applications").select("jobId", "startedAt").get();
        const rows = apps.docs.map((d) => ({ jobId: d.get("jobId"), t: Date.parse(d.get("startedAt") || "") || 0 }));
        const ids = tenants.map((t) => t.feedId);
        let n = 0;
        await db.runTransaction(async (tx) => {
          const cur = pipeline.parseWorkdayState((await tx.get(wdRef)).data()?.json);
          n = pipeline.seedWorkday(cur, rows, ids, nowMs);
          tx.set(wdRef, { json: JSON.stringify(cur), seeded: true, updatedAt: admin.firestore.Timestamp.now() }, { merge: true });
          Object.assign(state, cur);
        });
        logger.info(`Workday schedule: starting rates for ${n} tenant(s) from ${rows.length} applications`);
      } catch (e) { logger.warn(`Workday schedule: seeding failed: ${e?.message || e}`); }
    }
    // By value (2026-12-05; before: strict turns, every tenant every ~30 min), and since 2026-12-29 by time
    // unread x sqrt(rate) (lib/syncPipeline.cjs workdayPlan): a company that posts jobs of the person's types
    // often is read several times as often as a quiet one, and none waits past the cap.
    // Not the companies the server reads itself (lib/syncPipeline.cjs, "Workday from the server").
    // Nor the ones whose reads from Chrome keep failing, while they rest ("A company Chrome cannot read").
    const resting = tenants.filter((t) => pipeline.workdayResting(state[t.feedId], nowMs)).length;
    // And of the companies that refused Chrome before and are due again, one a round ("A company that refuses Chrome").
    const held = pipeline.workdayHeld(tenants.map((t) => t.feedId), state, nowMs);
    const byId = new Map(tenants.filter((t) => !pipeline.workdayServerReads(state[t.feedId], nowMs) && !pipeline.workdayResting(state[t.feedId], nowMs) && !pipeline.workdayLeased(state[t.feedId], nowMs) && !held.has(t.feedId)).map((t) => [t.feedId, t]));
    const roundMs = Math.max(60 * 1000, Math.min(30 * 60 * 1000, Number(data.roundMs) || WORKDAY_BROWSER_ROUND_MS));
    // Companies a minute by the Pacific clock, fewer for a day after a refusal (lib/syncPipeline.cjs workdayRate);
    // the same rate at any round length.
    const perMin = pipeline.workdayRate(nowMs, { slowUntil: st.data()?.slowUntil });
    // A second browser of the owner's that was just given companies has used its part of the round.
    const perRound = Math.max(2, Math.round((perMin * roundMs) / 60000)) - pipeline.workdayJustHanded(state, nowMs);
    const picked = perRound > 0 ? pipeline.workdayPlan([...byId.keys()], state, perRound, nowMs) : [];
    // Each hand-out is counted; the company's next good read clears the count (workdayAfterRead).
    if (picked.length) {
      await db.runTransaction(async (tx) => {
        const cur = pipeline.parseWorkdayState((await tx.get(wdRef)).data()?.json);
        for (const id of picked) cur[id] = pipeline.workdayHanded(cur[id], nowMs);
        tx.set(wdRef, { json: JSON.stringify(cur), resting, rate: perMin, updatedAt: admin.firestore.Timestamp.now() }, { merge: true });
      }).catch((e) => logger.warn(`Workday schedule: hand-outs not saved: ${e?.message || e}`));
    }
    return { tenants: picked.map((id) => ({ feedId: id, apiBase: byId.get(id).parsed.apiBase })) };
  }
  // What a round did, as Chrome saw it (a 429 there pauses the reader for 15 minutes): kept for the health of the reader.
  if (data.action === "report") {
    const n = (v) => Math.max(0, Math.min(10000, Math.round(Number(v) || 0)));
    // refused: the companies whose sites answered 429 this round (extension 1.12.199 names them).
    const refused = [...new Set((Array.isArray(data.refused) ? data.refused : []).map(String))].slice(0, 20);
    // (refused is written even when 0: the document is merged, and a count left from an earlier round read as this one's.)
    const round = { planned: n(data.planned), read: n(data.read), found: n(data.found), failed: n(data.failed), paused: data.paused === true, refused: refused.length };
    await db.collection("system").doc("workdayReader").set({ lastRound: { at: admin.firestore.Timestamp.now(), ...round } }, { merge: true });
    if (refused.length) {
      const nowMs = Date.now();
      let marked = 0;
      await db.runTransaction(async (tx) => {
        const cur = pipeline.parseWorkdayState((await tx.get(wdRef)).data()?.json);
        marked = 0;
        // Only a company this account was handed: its entry carries the hand-out.
        for (const id of refused) if (cur[id]?.p) { cur[id] = pipeline.workdayRefused(cur[id], nowMs); marked += 1; }
        if (marked) tx.set(wdRef, { json: JSON.stringify(cur), updatedAt: admin.firestore.Timestamp.now() }, { merge: true });
      }).catch((e) => logger.warn(`Workday schedule: refusals not saved: ${e?.message || e}`));
      if (marked) logger.info(`Workday from Chrome: ${marked} compan${marked === 1 ? "y" : "ies"} answered 429 and rest${marked === 1 ? "s" : ""} (${refused.join(", ")})`);
    }
    // Refused, or most reads failed: the rate that ran for weeks, for a day (lib/syncPipeline.cjs workdayRate).
    if (pipeline.workdayTrouble(round)) {
      const until = Date.now() + pipeline.WD_SLOW_MS;
      await wdRef.set({ slowUntil: until, slowWhy: round }, { merge: true });
      logger.warn(`Workday from Chrome: a round was ${round.paused ? "refused (429)" : `mostly failed (${round.failed} of ${round.planned})`}; at most ${pipeline.WD_RATE_SAFE} companies a minute until ${new Date(until).toISOString()}`);
    }
    return { ok: true };
  }
  if (data.action !== "ingest") throw new HttpsError("invalid-argument", "Unknown action.");
  const feedId = String(data.feedId || "");
  const feedSnap = await db.collection("users").doc(uid).collection("feeds").doc(feedId).get();
  if (!feedSnap.exists || String(feedSnap.data().source || "").toLowerCase() !== "workday") throw new HttpsError("not-found", "No such Workday feed.");
  // data.pages: the newest pages in order (offset 0, 20, …); data.page: page 1 alone (older extensions).
  const sentPages = (Array.isArray(data.pages) ? data.pages : [data.page]).filter((p) => p && typeof p === "object").slice(0, WORKDAY_BROWSER_MAX_PAGES);
  const postings = [];
  const seenPaths = new Set();
  for (const p of sentPages) {
    for (const j of (Array.isArray(p.jobPostings) ? p.jobPostings : []).slice(0, WORKDAY_PAGE_SIZE)) {
      const key = String(j?.externalPath || JSON.stringify(j));
      if (seenPaths.has(key)) continue; // a posting that moved down between two page reads
      seenPaths.add(key);
      postings.push(j);
    }
  }
  const page = { total: Number(sentPages[0]?.total) || 0, jobPostings: postings };
  const details = data.details && typeof data.details === "object" ? data.details : null;
  const provided = { page, details: details || {}, need: [], pagesSent: Math.max(1, sentPages.length), needPage: null };
  const now = admin.firestore.Timestamp.now();
  const deferSeen = [];
  const jobs = await fetchWorkdayNewJobs({ userId: uid, feedId, url: String(feedSnap.data().url || "").trim(), now, runBudget: { remaining: ID_SOURCE_MAX_NEW_PER_FEED }, provided, deferSeen, targets: await workdayTargets(uid).catch(() => null) });
  if (jobs.length) await db.collection("users").doc(uid).collection("workdayInbox").add({ feedId, jobs, at: admin.firestore.FieldValue.serverTimestamp() });
  // Marked seen only now that the postings are in the inbox (the sync writes them from there).
  for (const mark of deferSeen) await commitSeen(mark);
  // needPage: the offset of the next page to send (every posting sent was new).
  const more = provided.needPage != null ? { needPage: provided.needPage } : {};
  if (provided.need.length && !details) return { need: provided.need, ...more };
  // Read: its turn is taken, its rate learns from what was found (new
  // postings of the person's job types), and the sync takes Workday from the inbox.
  let matched = 0;
  if (jobs.length) {
    try {
      const targets = await workdayTargets(uid);
      matched = jobs.filter((j) => shouldAssess(String(j?.list?.title || j?.detail?.title || ""), targets).assess).length;
    } catch (_) { matched = 0; }
  }
  await db.runTransaction(async (tx) => {
    const st = await tx.get(wdRef);
    const state = pipeline.parseWorkdayState(st.data()?.json);
    // How long the company had gone unread when these postings were found (lib/syncPipeline.cjs addFinds).
    const prevOk = Number(state[feedId]?.ok) || 0;
    const day = new Date(now.toMillis() - 8 * 3600 * 1000).toISOString().slice(0, 10); // Pacific day, as Greenhouse's
    const finds = matched > 0 && prevOk > 0
      ? { find: pipeline.addFinds(st.data()?.find, matched, (now.toMillis() - prevOk) / 60000, day), findDays: pipeline.keepFindDays(st.data()?.findDays, st.data()?.find, day) }
      : {};
    state[feedId] = pipeline.workdayAfterRead(state[feedId], matched, now.toMillis());
    tx.set(wdRef, { json: JSON.stringify(state), updatedAt: now, ...finds }, { merge: true });
  });
  await db.collection("system").doc("workdayReader").set({ lastRunAt: now, via: "chrome" }, { merge: true });
  return { found: jobs.length, ...more };
});

exports.applicationCounts = onCall({ region: REGION, maxInstances: 10 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Login required.");
  const col = db.collection("users").doc(uid).collection("applications");
  // The caller's local midnight, for "sent today" (the site's chart and ticker count from it); within the last 2 days.
  const dayStartMs = Date.parse(String(request.data?.dayStart || ""));
  const dayStart = Number.isFinite(dayStartMs) && Date.now() - dayStartMs <= 48 * 3600e3 && dayStartMs <= Date.now() ? dayStartMs : 0;
  const dayAgo = new Date(Math.min(Date.now() - 24 * 60 * 60 * 1000, dayStart || Infinity)).toISOString();
  const [open, recent, userSnap] = await Promise.all([
    col.where("status", "in", ["needs_attention", "error", "in_progress", "ready"]).get(),
    col.where("submittedAt", ">=", dayAgo).get(),
    db.collection("users").doc(uid).get(),
  ]);
  // "Start fresh" on the Applications page hides older records there; the popup follows it.
  const sinceRaw = userSnap.exists ? userSnap.data()?.applicationsSince : null;
  const since = sinceRaw?.toMillis ? sinceRaw.toMillis() : (Date.parse(sinceRaw || "") || 0);
  return tabCounts([...open.docs, ...recent.docs].map((d) => d.data()), Date.now(), { since, dayStart });
});

exports.dailyAggregationReconciliation = onSchedule(
  {
    region: REGION,
    schedule: "every day 03:00",
    timeZone: "America/Los_Angeles",
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 1,
  },
  async () => {
    const userIds = await listUserIdsToProcess();

    for (const userId of userIds) {
      // The rebuild reads the jobs and then writes the lists: a sync merging
      // its new jobs in between would lose them until the next night.
      const lockToken = await acquireSyncLock("nightlyRebuild", { holdMs: 5 * 60 * 1000, waitMs: 4 * 60 * 1000 });
      if (!lockToken) logger.warn("dailyAggregationReconciliation: the sync lock is still held; rebuilding anyway");
      try {
        // Saved jobs read again with today's location rules first; the lists are rebuilt without the ones removed.
        if (userId === ADMIN_UID) await recheckJobPlaces(userId).catch((err) => logger.error(`recheckJobPlaces failed: ${err?.message || err}`));
        const result = await rebuildAggregations(userId).finally(() => releaseSyncLock(lockToken));
        logger.info(`Aggregation rebuilt for ${userId}: ${result.totalJobs} jobs, ${result.cities} cities, ${result.companies} companies`);
        await archiveDeadFeeds(userId).catch((err) => logger.error(`archiveDeadFeeds failed: ${err?.message || err}`));
        await rebuildFeedList(userId);
      } catch (err) {
        logger.error(`Aggregation rebuild failed for ${userId}: ${err?.message || err}`);
      }
    }

    // Every application summary compared with its record, and repaired (lib/appIndex.cjs). 0 differences is the
    // normal night; anything else is logged and shows in the 3 AM report.
    for (const u of (await db.collection("users").select().get()).docs) {
      try {
        if ((await u.ref.collection("applications").limit(1).get()).empty) continue;
        const r = await appIndex.audit(db, u.id);
        await u.ref.collection("syncState").doc("appIndexAudit").set({ ...r, at: admin.firestore.Timestamp.now() });
        logger.info(`appIndex audit ${u.id}: ${r.applications} applications on ${r.pages} pages; missing ${r.missing}, stale ${r.stale}, extra ${r.extra}${r.built ? " (built)" : ""}`);
      } catch (err) { logger.error(`appIndex audit failed for ${u.id}: ${err?.message || err}`); }
      // Dismissed applications: deleted, or cut down to a marker that still stops a second application (lib/appCleanup.cjs).
      try {
        const r = await require("./lib/appCleanup.cjs").run(db, u.id);
        if (r.removed || r.slimmed) logger.info(`dismissed applications ${u.id}: ${r.removed} deleted, ${r.slimmed} cut down to markers, ${r.kept} markers kept`);
      } catch (err) { logger.warn(`dismissed applications clean-up failed for ${u.id}: ${err?.message || err}`); }
      // Kept resume PDFs older than 3 days, and head-start requests nothing answered (exports.warmTailoredResume).
      try {
        const old = await u.ref.collection("tailoredResumePdfs").where("at", "<", admin.firestore.Timestamp.fromMillis(Date.now() - 3 * 86400000)).select().get();
        const stuck = await u.ref.collection("resumeWarm").where("at", "<", Date.now() - 3600000).select().get();
        const refs = [...old.docs, ...stuck.docs].map((d) => d.ref);
        for (let i = 0; i < refs.length; i += 400) { const b = db.batch(); for (const r of refs.slice(i, i + 400)) b.delete(r); await b.commit(); }
        if (refs.length) logger.info(`resume PDFs ${u.id}: ${old.size} older than 3 days removed, ${stuck.size} unanswered head start(s) removed`);
      } catch (err) { logger.warn(`resume PDF clean-up failed for ${u.id}: ${err?.message || err}`); }
    }

    // The sync updates these incrementally; rebuild every user's score rollup
    // from scratch once a day so any drift is corrected.
    const { rebuildUserJobScores } = require("./lib/userJobScores.cjs");
    for (const uid of await listAiEnabledUserIds()) {
      if (uid === ADMIN_UID) continue; // rebuildAggregations already did the admin's
      await rebuildUserJobScores(uid).catch((err) => logger.error(`myJobScores rebuild failed for ${uid}: ${err?.message || err}`));
    }
  }
);

// Internal helpers for the local scripts (scripts/harvest-week.mjs, check-board.mjs, location-audit.mjs …) and the
// tests. Non-enumerable, so Firebase's function discovery never sees it and nothing is deployed for it.
Object.defineProperty(module.exports, "__internals", {
  enumerable: false,
  value: { harvestFeedJobs, workdayReqIdFromRow, fetchWorkdayNewJobs, loadActiveFeeds, jobTypesFor, ADMIN_UID, normalizeJobMinimal, jobMatchesLocationFilter, placeOfJob, jobInUS, extractLocationTokens, parseBoardFeedUrl, fetchBoardNewJobs, placeIsForeign, accountLive, feedListEntry, errorKey, listAiEnabledUserIds, recheckJobPlaces },
});
