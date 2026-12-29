#!/usr/bin/env node
// replay-history.mjs — every answer JobWatch ever submitted, checked two ways:
//
//   1. checks: known kinds of wrong answer (the 2026-12-09 audit of 4,276
//      applications), counted in what was submitted and in what today's rules
//      would answer for the same question;
//   2. replay: each submitted Yes/No answer run through today's rules; the
//      ones that now differ are listed, by question class.
//
// A rule change is right when its check reads 0 under "today" and the replay
// shows no new difference that is not the intended fix.
//
// Usage:
//   node scripts/replay-history.mjs --pull            # fetch every application to .cache/apps.jsonl first
//   node scripts/replay-history.mjs [apps.jsonl]      # run (default: scripts/.cache/apps.jsonl)
//   add --diffs to list every replay difference, --check <id> to list a check's hits under today's rules
//   add --api to read through JobWatch's API instead of the database tunnel (scripts/lib/admin-api.mjs): the
//   applications for --pull, and the Profile and resume. For a Mac without the Session Manager plugin.
//
// Read-only: nothing is written to the database.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../functions/index.js"));
// --api: no tunnel. The nightly audit of 2026-12-28 stopped here for want of one, and five nights went unread.
const viaApi = process.argv.includes("--api");
const api = viaApi ? await import("./lib/admin-api.mjs") : null;
const { db, ADMIN_UID, getProfile, getResume } = viaApi
  ? { db: null, ADMIN_UID: api.ADMIN_UID, getProfile: () => api.getDoc(`users/${api.ADMIN_UID}`), getResume: () => api.getDoc(`users/${api.ADMIN_UID}/resume/profile`) }
  : await import("../worker/lib/firestore.mjs");
const { buildProfileForJob } = require("./lib/apply/ashby.cjs");
const { withDerivedStatus } = require("./lib/apply/derivedStatus.cjs");
const { applicationResume } = require("./lib/apply/applicationResume.cjs");
const E = await import("../functions/lib/apply/answer-engine.mjs");

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
// (Without --check, indexOf is -1 and args[0] was taken for the check's name: a file given first was ignored and the
// cached one read instead, found 2026-12-28.)
const checkName = flag("--check") ? args[args.indexOf("--check") + 1] : null;
const file = args.find((a) => !a.startsWith("--") && a !== checkName) || path.join(here, ".cache/apps.jsonl");

if (flag("--pull")) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const rows = viaApi
    ? await api.listDocs(`users/${ADMIN_UID}/applications`)
    : (await (await db()).collection(`users/${ADMIN_UID}/applications`).get()).docs.map((x) => ({ id: x.id, ...x.data() }));
  const out = fs.createWriteStream(file);
  for (const v of rows) { delete v.records; out.write(JSON.stringify(v) + "\n"); }
  await new Promise((r) => out.end(r));
  console.log(`pulled ${rows.length} applications to ${file}`);
}

const user = withDerivedStatus(await getProfile());
const resume = applicationResume(user, await getResume());
const P = buildProfileForJob(user, resume, { title: "Software Engineer", companyName: "X", locationName: "San Francisco, CA", descriptionHtml: "" });
const first = String(user.firstName || "").toLowerCase(), last = String(user.lastName || "").toLowerCase();
const city = String(user.city || "").toLowerCase(), zip = String(user.postalCode || user.zip || "");
const expiryYear = String(user.visaExpiration || "").match(/\d{4}/)?.[0] || "";
// The person's own places (city and metro names) and whether they would relocate, for the consistency checks.
const own = [...new Set([city, ...[P.metroArea, ...(P.metroAreas || [])].map((x) => String(x || "").toLowerCase())].filter((x) => x && x.length > 2))];
const relocates = /^y/i.test(String(user.willingToRelocate || ""));
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The city the application's own Location box was given (set per application below): an answer saying the person
// is not there contradicts it (Crunchyroll: Location "San Francisco", then "I am NOT in San Francisco", 2026-11-09).
let rowLocation = "";

// Each check: does this (label, answer) pair show the mistake?
const CHECKS = {
  bot: ["says the applicant is an AI or a bot", (l, a) => /\b(i am|i'm)\s+(an?\s+)?(ai|bot|robot)\b(?=\s*(,|\.|or\b|$))|\bautomated program\b/i.test(a) || (/if you are an ai agent|llm assistance.{0,40}being used/i.test(l) && /^yes\b/i.test(a))],
  address: ["whole-address box with only the street line", (l, a) => /\b(legal|home|mailing|residential|current|permanent|full|physical) address\b/i.test(l) && !/line ?[12]|street|city|state|zip|postal|country|e-?mail|\bip\b|web|url|brazil|cep/i.test(l) && zip && !a.includes(zip) && !a.toLowerCase().includes(city)],
  names: ["both-names box without both names", (l, a) => /\b(first|given) (and|&) (last|family) names?\b|\bfull (legal )?name\b|legal full name|typing your full name/i.test(l) && !/school|company|employer|reference|manager|recruiter|referr|friend|family member|have you added/i.test(l) && !(a.toLowerCase().includes(first) && a.toLowerCase().includes(last))],
  transgender: ["transgender answered Yes", (l, a) => /transgender/i.test(l) && /^yes/i.test(a)],
  usPerson: ["claims U.S. citizen / U.S. person / other permanent residency", (l, a) => (/u\.?s\.? person|u\.s\. citizen currently living/i.test(l) && /^yes|^i am a u\.?s\.? person/i.test(a)) || (/since obtaining your most recent citizenship/i.test(l) && /^yes/i.test(a))],
  unrestricted: ["unrestricted / permanent / indefinite authorization: Yes", (l, a) => /(without (any )?restrictions?|unrestricted (legal |lawful )?(right|authori)|unlimited and unrestricted|permanent(ly)? (authoriz|work)|permanent authorization|indefinite period)/i.test(l) && !/driver|minimum age|in what countries/i.test(l) && /^yes\b/i.test(a)],
  sponsorNo: ["says no sponsorship needed", (l, a) => /sponsor/i.test(l) && /\b(require|need)/i.test(l) && !/without|not require|no sponsorship|singapore|not eligible|\b(uk|canada|europe|germany|ireland|india|australia)\b/i.test(l) && /^no\b/i.test(a)],
  expiry: ["work authorization end date later than the Profile's", (l, a) => expiryYear && /\b20(2[89]|3\d)\b/.test(a) && /authori[sz]|opt\b|visa|work permit|expire|valid/i.test(`${l} ${a}`) && !/\b(would|if|eligible|could|extension)\b/i.test(a) && !a.includes(expiryYear)],
  yearsNo: ["'N or greater years of experience' answered No (has them)", (l, a) => /^do you have \d (or greater )?years of experience\?/i.test(l.trim()) && /^no/i.test(a)],
  yearsBucket: ["experience bucket below the real years", (l, a) => /years?/i.test(l) && /experience/i.test(l) && !/\b(manag|lead|java|go\b|rust|c\+\+|kotlin|scala|ruby|php|swift|aws|gcp|azure|kubernetes|salesforce|ml\b|machine learning)/i.test(l) && /^(3\s*(-|to)\s*5|less than 5|0\s*(-|to)\s*5|1\.5\s*(-|to)\s*5|4\s*(-|to)\s*5|1\s*(-|to)\s*3|2\s*(-|to)\s*4|less than [234])\b/i.test(a)],
  currentLocation: ["current location is not the person's", (l, a) => /^(current location|where are you (currently )?(located|based)|current city)/i.test(l.trim()) && city && !a.toLowerCase().includes(city) && !/bay area|^sf\b/i.test(a)],
  hearInternal: ["'how did you hear' names an internal, alumni or regional board", (l, a) => /hear|source|find out|learn about/i.test(l) && /internal job board|\(grow\)|alumni|campus|university job|instahyre|mexico|chennai|^state job board$|personal contact|told me about/i.test(a)],
  // ("A personal contact at Google/Alphabet told me about the opportunity", Waymo, added 2026-12-22.)
  hourlyForSalary: ["hourly rate given for an annual pay question", (l, a) => /salary|compensation|pay\b/i.test(l) && !/hour|rate\b|contract/i.test(l) && /per hour|\/\s*h(ou)?r\b|\bhourly\b/i.test(a)],
  salaryState: ["pay question answered with a place", (l, a) => /salary|compensation expectation/i.test(l) && /^(california|san francisco|united states)$/i.test(a)],
  uniEmail: ["university email holds a school name", (l, a) => /university e-?mail|school e-?mail|\.edu e-?mail/i.test(l) && !/@|^n\/?a$|^none$/i.test(a)],
  meta: ["the AI's own reasoning or a refusal typed in", (l, a) => /in front of me|in my notes|wait i should|the question asks|so i (will not|cannot) (claim|answer|invent|make)|i will not invent|question (id|text)\b|paste the (full )?question|NEEDS_REVIEW/i.test(a)],
  docTalk: ["talks about 'the resume / posting'", (l, a) => a.length > 60 && /\b(the|my) (resume|profile|job description|job posting)\b (shows|says|lists|mentions|does not)/i.test(a)],
  notWhereFormSays: ["says the person is not in the city the form's Location box gives", (l, a) => rowLocation.length > 2 && new RegExp(`\\b(not|n't)\\b.{0,30}\\b${esc(rowLocation)}\\b`, "i").test(a)],
  notInOwnCity: ["says the person is not in their own city or metro", (l, a) => own.some((c) => new RegExp(`\\b${esc(c)}\\b`, "i").test(l)) && own.some((c) => new RegExp(`\\b(not|n't)\\b.{0,25}\\b(in|based in|located in|living in|live in|reside in)\\b.{0,10}\\b${esc(c)}\\b`, "i").test(a))],
  relocateNo: ["not open to relocation, though the Profile says they would relocate", (l, a) => relocates && /relocat/i.test(`${l} ${a}`) && /\bnot (be )?(open|willing|able) to relocat|unable to relocate|\bnor? open to relocation|and not open to relocation/i.test(a)],
  salaryDodge: ["a pay question answered without a number", (l, a) => /salary|compensation|total rewards|pay expectation|desired pay/i.test(l) && !/incentive|bonus|equity|range (meet|align)|comfortable|history|current/i.test(l) && /rather not|prefer not|do not have a (set|specific)|not (yet )?(have|name|put|share|give) a (number|figure)|open to a fair|negotiable/i.test(a) && !/\d{2,3},?\d{3}|\$\s?\d/.test(a)],
  ackNo: ["acknowledgement answered 'do not acknowledge'", (l, a) => /acknowledg|code of conduct/i.test(l) && /do not acknowledge|^no\b/i.test(a) && /\b(i acknowledge|acknowledge (that|and)|please acknowledge|must follow)\b/i.test(l)],
};

const rows = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.status === "submitted");
const opt = (o) => ({ label: o, value: o });
const asQuestion = (label, type, answer) => {
  const choice = /^(yes|no)$/i.test(answer) && ["select", "boolean", "radio", ""].includes(type);
  return { label, required: true, fields: [{ name: "q", type: choice ? "multi_value_single_select" : type === "longtext" ? "textarea" : "input_text", values: choice ? ["Yes", "No"].map(opt) : [] }] };
};
const nowAnswer = (label, type, answer) => {
  try { const r = E.answerQuestion(asQuestion(label, type, answer), P, null); const v = r.answers?.[0]?.value; return v == null ? null : String(v); } catch { return null; }
};

// Hits under today's rules that were read and found right (2026-12-15): the check's words match, the answer is true.
// Each entry is one question and one answer, so a new wording still counts. [check, question start, answer]
const REVIEWED = [
  ["usPerson", /^Will you now or in the future require employment visa sponsorship \(e\.g\., H-1B/, /^Yes$/], // needs sponsorship: true
  ["usPerson", /^U\.S\. Export Control laws require that access to certain technical information/, /^Yes\. I am legally authorized to work/], // authorized, not a U.S. person claim (Muon Space)
  ["usPerson", /^Are you authorized to work in the United States\? NOTE: If hired, proof of US persons/, /^Yes$/], // authorized on OPT: true
  ["unrestricted", /^This position is not eligible for employment-based visa sponsorship\. Applicants must possess unrestricted/, /^Yes$/], // the question is "will you require sponsorship" (DigiCert)
  ["sponsorNo", /^Are you a U\.S\. Person \(U\.S\. Citizen, National, Lawful Permanent Resident, Refugee, or Asylee\)/, /^No$/], // not a U.S. person: true
  ["sponsorNo", /^Will you require any sponsorship to relocate to/, /^No$/], // relocation help, not a visa (the owner: relocation assistance No)
  ["sponsorNo", /^You must reside in the United States and be legally authorized for permanent employment/, /^No$/], // not authorized permanently: true
  ["yearsNo", /^Do you have 7 or greater years of experience\?/, /^No$/], // 5.8 years
  ["currentLocation", /^Where are you currently located\? \(State\)/, /^California$/], // San Francisco, California
  ["ackNo", /^All Capital One associates must follow the Code of Conduct/, /^No$/], // saved label cut at 300 characters; the live form gets Yes
  ["ackNo", /^Have you worked at Wiley previously\?/, /^No$/], // never worked there: true
];
const reviewed = (id, label, answer) => REVIEWED.some(([c, q, a]) => c === id && q.test(label.replace(/\s+/g, " ").trim()) && a.test(answer));

const tally = Object.fromEntries(Object.keys(CHECKS).map((k) => [k, { was: new Set(), wasAnswers: 0, last: "", today: 0, todayEx: new Map() }]));
const replay = { compared: 0, differ: [], byClass: {} };
const seenLabel = new Map(); // label|type|yn -> today's answer (the rules are deterministic)
let answers = 0;
for (const r of rows) {
  rowLocation = String(Object.values(r.answersLog || {}).find((v) => /^location( \(city\))?$|^city$/i.test(String(v.label || "").trim()))?.answer || "").split(",")[0].trim();
  for (const v of Object.values(r.answersLog || {})) {
    const label = String(v.label || ""), answer = String(v.answer ?? "").trim(), type = String(v.type || "");
    if (!label || !answer || v.source === "empty") continue;
    answers++;
    // What the site filled itself (its résumé import, an earlier application: source "prefilled") went out and is
    // checked, but today's rules did not write it, so it is not replayed.
    const key = `${label}|${type}|${/^(yes|no)$/i.test(answer)}`;
    if (v.source !== "prefilled" && !seenLabel.has(key)) seenLabel.set(key, nowAnswer(label, type, answer));
    const now = v.source === "prefilled" ? null : seenLabel.get(key);
    for (const [id, [, test]] of Object.entries(CHECKS)) {
      let hit = false; try { hit = test(label, answer); } catch { hit = false; }
      if (hit) { const t = tally[id]; t.was.add(r.id); t.wasAnswers++; const at = String(r.submittedAt || r.appliedAt || ""); if (at > t.last) t.last = at; }
      if (now != null) { let h2 = false; try { h2 = test(label, now); } catch { h2 = false; } if (h2 && !reviewed(id, label, now)) { tally[id].today++; const k = `${label.replace(/\s+/g, " ").slice(0, 110)} => ${now.slice(0, 70)}`; tally[id].todayEx.set(k, (tally[id].todayEx.get(k) || 0) + 1); } }
    }
    if (/^(yes|no)$/i.test(answer) && ["select", "boolean", "radio", ""].includes(type) && now != null) {
      replay.compared++;
      if (now.toLowerCase() !== answer.toLowerCase()) {
        const cls = E.classifyQuestion(asQuestion(label, type, answer)) || "?";
        replay.byClass[cls] = (replay.byClass[cls] || 0) + 1;
        replay.differ.push({ cls, company: r.companyName, label: label.replace(/\s+/g, " ").slice(0, 150), was: answer, now, source: v.source || "" });
      }
    }
  }
}

console.log(`${rows.length} submitted applications, ${answers} answers, ${seenLabel.size} distinct questions\n`);
console.log("check                submitted (apps, last seen)   today's rules (answers)");
for (const [id, [desc]] of Object.entries(CHECKS)) {
  const t = tally[id];
  console.log(`${id.padEnd(16)} ${String(t.was.size).padStart(5)} apps  ${t.last.slice(0, 10).padEnd(10)}   ${String(t.today).padStart(5)}   ${desc}`);
}
console.log(`\nreplay: ${replay.compared} Yes/No answers compared, ${replay.differ.length} differ today`);
console.log(Object.entries(replay.byClass).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", "));
if (flag("--diffs")) {
  const agg = new Map();
  for (const d of replay.differ) { const k = `[${d.cls}] ${d.label} | was ${d.was} -> now ${d.now} (${d.source})`; agg.set(k, (agg.get(k) || 0) + 1); }
  for (const [k, n] of [...agg].sort((a, b) => b[1] - a[1])) console.log(n, k);
}
const only = args[args.indexOf("--check") + 1];
if (flag("--check") && tally[only]) for (const [k, n] of [...tally[only].todayEx].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(n, k);
process.exit(0);
