#!/usr/bin/env node
// Which code read how many documents (functions/lib/readMeter.cjs logs the counts; this adds them up).
//   node scripts/read-report.mjs [minutes=60]
// Prints, for the window: the server's reads by function and by line of code, per hour at this rate, and beside
// them the project's whole read count from Cloud Monitoring, so what is left over is the browsers' and the
// extension's. Uses this Mac's gcloud login.
import { execFileSync } from "node:child_process";

const PROJECT = "greenhouse-jobs-scrapper";
const minutes = Math.max(5, Number(process.argv[2]) || 60);
const end = new Date(); const start = new Date(end - minutes * 60000);
const gcloud = (args) => execFileSync("gcloud", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });

const rows = JSON.parse(gcloud(["logging", "read", `jsonPayload.message="readMeter" AND timestamp>="${start.toISOString()}"`, "--project", PROJECT, "--format", "json", "--limit", "50000"]) || "[]");
const byService = new Map(), bySite = new Map();
let lookups = 0, queryDocs = 0;
for (const r of rows) {
  const m = r.jsonPayload?.readMeter; if (!m) continue;
  lookups += m.lookups || 0; queryDocs += m.queryDocs || 0;
  const s = byService.get(m.service) || { docs: 0, lines: 0 };
  s.docs += (m.lookups || 0) + (m.queryDocs || 0); s.lines += 1; byService.set(m.service, s);
  for (const x of m.sites || []) { const k = `${m.service}  ${x.site}`; bySite.set(k, (bySite.get(k) || 0) + x.docs); }
}
const server = lookups + queryDocs;
const perHour = (n) => Math.round((n / minutes) * 60).toLocaleString();
console.log(`Server reads, last ${minutes} min (${rows.length} log lines): ${server.toLocaleString()} documents (${lookups.toLocaleString()} lookups, ${queryDocs.toLocaleString()} from queries) = ${perHour(server)} an hour`);
console.log("\nBy function                          documents   an hour");
for (const [k, v] of [...byService.entries()].sort((a, b) => b[1].docs - a[1].docs)) console.log(`  ${String(k).padEnd(32)} ${String(v.docs.toLocaleString()).padStart(9)} ${perHour(v.docs).padStart(9)}`);
console.log("\nBy line of code (top 30)                                   documents   an hour");
for (const [k, v] of [...bySite.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`  ${k.padEnd(56)} ${String(v.toLocaleString()).padStart(9)} ${perHour(v).padStart(9)}`);

// The whole project's reads over the same minutes (Cloud Monitoring lags a few minutes, so this can read low).
try {
  const token = gcloud(["auth", "print-access-token"]).trim();
  const u = new URL(`https://monitoring.googleapis.com/v3/projects/${PROJECT}/timeSeries`);
  u.searchParams.set("filter", 'metric.type="firestore.googleapis.com/document/read_count"');
  u.searchParams.set("interval.startTime", start.toISOString()); u.searchParams.set("interval.endTime", end.toISOString());
  u.searchParams.set("aggregation.alignmentPeriod", "60s"); u.searchParams.set("aggregation.perSeriesAligner", "ALIGN_SUM"); u.searchParams.set("aggregation.crossSeriesReducer", "REDUCE_SUM");
  const j = await (await fetch(u, { headers: { authorization: `Bearer ${token}` } })).json();
  const all = (j.timeSeries || []).reduce((a, s) => a + s.points.reduce((b, p) => b + Number(p.value.int64Value || 0), 0), 0);
  console.log(`\nAll reads in the project over the same minutes: ${all.toLocaleString()} (${perHour(all)} an hour). Not the server's: about ${Math.max(0, all - server).toLocaleString()} (browsers and the extension).`);
} catch { console.log("\n(The project's total was not available.)"); }
