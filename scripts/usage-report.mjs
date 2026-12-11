#!/usr/bin/env node
// Yesterday's usage against its limits, for the nightly report (scripts/nightly-audit/PROMPT.md).
//   node scripts/usage-report.mjs
// Reads Cloud Monitoring with this Mac's gcloud login, and a few status documents. Prints one line per measure and
// "OVER" beside any that passed its limit. The limits are about twice what the system uses when it is healthy
// (2026-12-10: 0.6 M reads and 50,000 CPU-seconds a day after the summaries; 3.2 M and 80,000 before).
import { execFileSync } from "node:child_process";
import { db as dbf, ADMIN_UID } from "../worker/lib/firestore.mjs";

const PROJECT = "greenhouse-jobs-scrapper";
const LIMITS = { reads: 1_500_000, writes: 400_000, cpuSeconds: 100_000, docPct: 85 };
let token = "";
try { token = execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* no gcloud login */ }

const end = new Date(); end.setUTCMinutes(0, 0, 0);
const start = new Date(end - 24 * 3600e3);
async function total(filter, group = []) {
  if (!token) return null;
  const u = new URL(`https://monitoring.googleapis.com/v3/projects/${PROJECT}/timeSeries`);
  u.searchParams.set("filter", filter);
  u.searchParams.set("interval.startTime", start.toISOString());
  u.searchParams.set("interval.endTime", end.toISOString());
  u.searchParams.set("aggregation.alignmentPeriod", "86400s");
  u.searchParams.set("aggregation.perSeriesAligner", "ALIGN_SUM");
  u.searchParams.set("aggregation.crossSeriesReducer", "REDUCE_SUM");
  for (const g of group) u.searchParams.append("aggregation.groupByFields", g);
  const j = await (await fetch(u, { headers: { authorization: `Bearer ${token}` } })).json();
  if (j.error) return null;
  return (j.timeSeries || []).map((s) => ({ key: Object.values({ ...(s.resource?.labels || {}), ...(s.metric?.labels || {}) }).filter((x) => x !== PROJECT).join(" ") || "all", v: s.points.reduce((a, p) => a + Number(p.value.int64Value ?? p.value.doubleValue ?? 0), 0) }));
}
const sum = (rows) => (rows ? rows.reduce((a, r) => a + r.v, 0) : null);
const line = (name, value, limit, unit = "") => console.log(`${name.padEnd(34)} ${value == null ? "not available" : Math.round(value).toLocaleString() + unit}${value != null && limit != null ? `   (limit ${limit.toLocaleString()}${unit})${value > limit ? "   OVER" : ""}` : ""}`);

console.log(`Usage, last 24 hours to ${end.toISOString().slice(0, 16)}Z${token ? "" : " (no gcloud login: the Cloud Monitoring numbers are missing)"}`);
line("Database reads", sum(await total('metric.type="firestore.googleapis.com/document/read_count"')), LIMITS.reads);
line("Database writes", sum(await total('metric.type="firestore.googleapis.com/document/write_count"')), LIMITS.writes);
const cpu = await total('metric.type="run.googleapis.com/container/cpu/allocation_time"', ["resource.label.service_name"]);
line("Server CPU-seconds", sum(cpu), LIMITS.cpuSeconds);
for (const r of (cpu || []).sort((a, b) => b.v - a.v).slice(0, 5)) console.log(`    ${r.key.padEnd(30)} ${Math.round(r.v).toLocaleString()}`);

// Documents that grow towards Firestore's 1 MiB limit, measured as Firestore counts them.
const size = (v) => (v == null ? 1 : typeof v === "string" ? Buffer.byteLength(v) + 1 : typeof v === "number" ? 8 : typeof v === "boolean" ? 1 : typeof v.toMillis === "function" ? 8 : Array.isArray(v) ? v.reduce((a, x) => a + size(x), 0) : Object.entries(v).reduce((a, [k, x]) => a + Buffer.byteLength(k) + 1 + size(x), 0));
const db = await dbf();
const pct = (d) => Math.round(((size(d) + 32) / 1048576) * 100);
for (const name of ["allJobs", "recentJobs", "myJobScores", "feedList"]) {
  const d = (await db.doc(`users/${ADMIN_UID}/aggregations/${name}`).get()).data();
  if (d) line(`Document ${name}`, pct(d), LIMITS.docPct, "% of 1 MiB");
}
const pages = await db.collection(`users/${ADMIN_UID}/applicationIndex`).get();
line(`Largest application summary page (of ${pages.size})`, Math.max(0, ...pages.docs.map((d) => pct(d.data()))), LIMITS.docPct, "% of 1 MiB");

// The summaries against the full records (the 3 AM audit), and the queue's own check of them.
const audit = (await db.doc(`users/${ADMIN_UID}/syncState/appIndexAudit`).get()).data();
console.log(`Summary audit                      ${audit ? `${audit.applications} applications; missing ${audit.missing}, stale ${audit.stale}, extra ${audit.extra}${audit.missing + audit.stale + audit.extra > 0 ? "   DRIFT (repaired)" : ""}` : "not run yet"}`);
const parity = (await db.doc(`users/${ADMIN_UID}/syncState/queueParity`).get()).data();
console.log(`Queue from summaries               ${parity ? `${parity.switched ? "in use" : `being checked: ${parity.ok || 0} matches in a row`}${parity.bad ? `; ${parity.bad} difference(s) so far, last ${JSON.stringify(parity.lastDiff)}` : ""}` : "no call yet"}`);
process.exit(0);
