// eligibility-recheck.mjs — applications sent to jobs the person could not take: today's eligibility rules
// (functions/lib/eligibility.cjs: clearance, citizenship, U.S. person, no sponsorship) run again over each submitted
// application's posting. The nightly audit runs it (2026-12-15: Onebrief and GRVTY required a clearance and were
// applied to; the audit only checked answers).
//
// Usage:
//   node scripts/eligibility-recheck.mjs              # applications submitted in the last 24 hours
//   node scripts/eligibility-recheck.mjs --hours 72
import { createRequire } from "node:module";
import { db as getDb, getProfile, ADMIN_UID } from "../worker/lib/firestore.mjs";

const require = createRequire(import.meta.url);
const { eligibilityOf, blockedReason, standingOf } = require("../functions/lib/eligibility.cjs");

const args = process.argv.slice(2);
const hi = args.indexOf("--hours");
const hours = hi >= 0 ? Number(args[hi + 1]) || 24 : 24;
const since = Date.now() - hours * 3600 * 1000;

const db = await getDb();
const standing = standingOf(await getProfile());
const user = db.collection("users").doc(ADMIN_UID);
const apps = (await user.collection("applications").where("status", "==", "submitted").get()).docs
  .map((d) => ({ id: d.id, ...d.data() }))
  .filter((a) => (Date.parse(a.submittedAt || a.appliedAt || "") || 0) >= since);

// A posting no longer saved (jobs expire after 3 days) is read from its board's public listing, when still open.
const ashbyBoards = new Map();
async function postingText(a) {
  const [board, org, id] = String(a.formKey || a.id || "").split("|");
  try {
    if (board === "ashby") {
      if (!ashbyBoards.has(org)) ashbyBoards.set(org, fetch(`https://api.ashbyhq.com/posting-api/job-board/${org}`).then((r) => (r.ok ? r.json() : { jobs: [] })));
      const j = ((await ashbyBoards.get(org)).jobs || []).find((x) => x.id === id || String(x.jobUrl || "").includes(id));
      return j?.descriptionPlain || j?.descriptionHtml || "";
    }
    if (board === "greenhouse") {
      const r = await fetch(`https://boards-api.greenhouse.io/v1/boards/${org}/jobs/${id}`);
      return r.ok ? String((await r.json()).content || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&") : "";
    }
    if (board === "lever") {
      const r = await fetch(`https://api.lever.co/v0/postings/${org}/${id}`);
      if (!r.ok) return "";
      const j = await r.json();
      return [j.descriptionPlain, ...(j.lists || []).map((l) => `${l.text}\n${l.content}`), j.additionalPlain].filter(Boolean).join("\n");
    }
  } catch (_) { /* closed or unreachable: not checked */ }
  return "";
}

const barred = [];
let read = 0;
const unread = [];
for (const a of apps) {
  const job = a.jobId ? (await user.collection("jobs").doc(String(a.jobId)).get()).data() : null;
  const text = job?.fullDescription || (await postingText(a));
  if (!text) { unread.push(`${a.companyName} | ${a.jobTitle}`); continue; }
  read += 1;
  const { flags, evidence } = eligibilityOf(`${a.jobTitle || job?.title || ""}. ${text}`);
  const why = blockedReason(flags, standing);
  if (why) barred.push({ company: a.companyName, title: a.jobTitle, submittedAt: a.submittedAt, why, line: evidence[flags.find((f) => evidence[f])] || "" });
}

console.log(`Submitted in the last ${hours} hours: ${apps.length}; postings read: ${read}; no saved posting: ${unread.length}`);
console.log(`Not eligible by today's rules: ${barred.length}`);
for (const b of barred) console.log(`  ${b.submittedAt} | ${b.company} | ${b.title} | ${b.why} | "${String(b.line).slice(0, 160)}"`);
if (unread.length) console.log(`No saved posting (not checked):\n  ${unread.join("\n  ")}`);
process.exit(0);
