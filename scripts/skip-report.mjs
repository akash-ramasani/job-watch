#!/usr/bin/env node
// skip-report.mjs — why fields were not answered on the first pass, across
// every application: grouped by cause, then by the question's wording.
//
// Read-only. The source is what each application already records:
// gateReasons ("[completeness] missing required: "<question>" (<cause>)"),
// needsAttention (left for the person) and the answers the AI rescue or the
// review put in afterwards. One form's miss is a symptom; a cause that shows
// on many forms is the thing to fix.
//
// Usage: node scripts/skip-report.mjs [--days 14] [--top 12] [--source ashby|greenhouse|lever|workday]
import { db, ADMIN_UID } from "../worker/lib/firestore.mjs";

const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1]; };
const days = Number(arg("--days", 14)), top = Number(arg("--top", 12)), only = arg("--source", "");
const since = Date.now() - days * 86400000;
const d = await db();
const snap = await d.collection("users").doc(ADMIN_UID).collection("applications").get();
const apps = snap.docs.map((x) => ({ id: x.id, ...x.data() }))
  .filter((a) => (Date.parse(a.lastStartedAt || a.startedAt || "") || 0) >= since && (!only || a.id.startsWith(only)));

/** The class a recorded cause belongs to. */
function causeOf(why) {
  const w = String(why || "").toLowerCase();
  if (/only you can answer|never answered by the ai/.test(w)) return "left for you on purpose (visa, citizenship, clearance, personal facts)";
  if (/is not an offered option/.test(w)) return "answer known, but no option on the form matched it";
  if (/unrecognized (select|question|field)|no rule/.test(w)) return "no rule knows this question (went to the AI)";
  if (/^ai\b|ai:|ai pick|ai declined|ai gave no answer|no option fits/.test(w)) return "the AI declined or had nothing to go on";
  if (/profile has no value|not in the profile|no .* in the profile|no .* on file/.test(w)) return "the Profile has no value for it";
  if (/follow-up to an answer we did not give|not applicable/.test(w)) return "follow-up that did not apply";
  if (/free-text|needs a link|work sample|password|referral/.test(w)) return "needs something only you have (link, sample, referral)";
  if (/still empty|could not be filled|not on page|waiting for the list|widget|timeout/.test(w)) return "the page did not take the answer (widget or timing)";
  if (/the form says|after submit|invalid|valid/.test(w)) return "the form refused the value";
  return "other";
}
/** The question with names and numbers flattened, so the same question on many forms counts once. */
const shape = (q) => String(q || "").toLowerCase().replace(/\s+/g, " ").replace(/\b\d[\d,.]*\b/g, "#").replace(/[*:]+$/, "").trim().slice(0, 110);

const rows = []; // { app, source, question, why, where }
for (const a of apps) {
  const source = a.id.split("|")[0];
  for (const r of a.gateReasons || []) {
    const m = String(r).match(/missing required:\s*"([\s\S]+?)"\s*\(([\s\S]*)\)?\s*$/);
    if (m) rows.push({ app: a.id, source, question: m[1], why: m[2].replace(/\)$/, ""), where: "first pass" });
  }
  for (const n of a.needsAttention || []) if (n?.label && n.label !== "form") rows.push({ app: a.id, source, question: n.label, why: n.note || "", where: "left for you" });
}
const rescued = apps.reduce((n, a) => n + Object.values(a.answersLog || {}).filter((v) => v?.type === "ai-rescue" || v?.type === "ai-review").length, 0);
const withMiss = new Set(rows.filter((r) => r.where === "first pass").map((r) => r.app)).size;
const by = (list, key) => { const m = new Map(); for (const r of list) { const k = key(r); (m.get(k) || m.set(k, []).get(k)).push(r); } return [...m.entries()].sort((x, y) => y[1].length - x[1].length); };

console.log(`\n${apps.length} application(s) in the last ${days} day(s)${only ? ` on ${only}` : ""} · ${apps.filter((a) => a.status === "submitted").length} submitted`);
console.log(`${withMiss} had at least one required question unanswered on the first pass · ${rescued} answer(s) put in later by the AI rescue or the review\n`);
const first = rows.filter((r) => r.where === "first pass");
console.log(`FIRST-PASS MISSES BY CAUSE (${first.length})`);
for (const [cause, list] of by(first, (r) => causeOf(r.why))) {
  console.log(`\n  ${String(list.length).padStart(4)}  ${cause}   [${new Set(list.map((r) => r.app)).size} application(s)]`);
  for (const [q, l] of by(list, (r) => shape(r.question)).slice(0, top)) console.log(`        ${String(l.length).padStart(3)}×  ${q}${l.length === 1 ? "" : ""}`);
}
const left = rows.filter((r) => r.where === "left for you");
console.log(`\nSTILL LEFT FOR YOU AT THE END (${left.length})`);
for (const [cause, list] of by(left, (r) => causeOf(r.why))) console.log(`  ${String(list.length).padStart(4)}  ${cause}`);
console.log(`\nBY BOARD (first-pass misses per application started)`);
for (const [s, list] of by(apps, (a) => a.id.split("|")[0])) console.log(`  ${s.padEnd(12)} ${first.filter((r) => r.source === s).length} miss(es) over ${list.length} application(s)`);
process.exit(0);
