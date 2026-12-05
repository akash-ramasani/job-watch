#!/usr/bin/env node
// stage-clock.mjs — where the minutes go between a job being published and
// the application being submitted, per job board (functions/lib/stageClock.cjs).
// Each cell is "median / p90" in minutes. Read-only unless --write.
//
// Usage:
//   node scripts/stage-clock.mjs                # the last 7 days, combined
//   node scripts/stage-clock.mjs 14 --daily     # the last 14 days, one table per day
//   node scripts/stage-clock.mjs --from 2026-12-01 --to 2026-12-04   # Pacific days, inclusive
//   add --live to ignore the rows the schedule has kept and use only what the jobs say now
//   node scripts/stage-clock.mjs --write        # also store users/{uid}/syncState/stageClock (14 days) for the page
import { createRequire } from "node:module";
import { db, ADMIN_UID } from "../worker/lib/firestore.mjs";

const require = createRequire(import.meta.url);
const { STAGES, computeStageClock, collectStageRows, readStoredStageRows, mergeStageRows, updateStageClock, dayKey, lastDayKeys } = require("../functions/lib/stageClock.cjs");

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : ""; };
const DAY = 86400000;
const from = opt("--from"), to = opt("--to");
const n = Math.max(1, Number(args.find((a) => /^\d+$/.test(a))) || 7);

const d = await db();
const now = Date.now();
// One day earlier than asked, so the first Pacific day is whole.
const sinceMs = from ? Date.parse(`${from}T00:00:00Z`) - DAY : now - (n + 1) * DAY;
const want = from
  ? (k) => k >= from && (!to || k <= to)
  : ((keys) => (k) => keys.has(k))(new Set(lastDayKeys(now, n)));
const live = await collectStageRows(d, ADMIN_UID, sinceMs);
// The rows the schedule has kept hold the publish and seen times read at the
// time; a job read now may have been edited or deleted since.
const kept = flag("--live") ? { rows: [] } : await readStoredStageRows(d, ADMIN_UID);
const all = mergeStageRows(kept.rows, live, { keepSinceMs: sinceMs });
all.reads = live.reads + (flag("--live") ? 0 : 1);
const rows = all.filter((r) => want(dayKey(r.submittedMs)));

const HEAD = { seen: "published>seen", scored: "seen>scored", started: "scored>started", submitted: "started>submitted", total: "total" };
const cell = (s, n) => (s ? `${s.p50.toFixed(1)} / ${Math.round(s.p90)}${s.n < n ? ` [${s.n}]` : ""}` : "n/a");
function table(title, groups) {
  console.log(`\n${title}`);
  console.log(["board".padEnd(12), "n".padStart(4), "late".padStart(5), "drop".padStart(5), ...STAGES.map((k) => HEAD[k].padStart(18))].join(" "));
  const order = Object.keys(groups).filter((k) => k !== "all").sort((a, b) => groups[b].n - groups[a].n);
  for (const k of [...order, "all"]) {
    const g = groups[k]; if (!g) continue;
    console.log([k.padEnd(12), String(g.n).padStart(4), String(g.late).padStart(5), String(g.dropped).padStart(5), ...STAGES.map((s) => cell(g[s], g.n).padStart(18))].join(" "));
  }
}

const out = computeStageClock(rows);
const dayKeys = Object.keys(out.days);
console.log(`${rows.length} submitted application(s), ${dayKeys[0] || "-"} to ${dayKeys[dayKeys.length - 1] || "-"} (Pacific), ${all.reads} Firestore reads. Minutes, median / p90.`);
console.log("[k] = only k of the n had both ends of that stage (the job was edited on the board or deleted before its times were kept).");
console.log("n = in the medians; late = over 24 h end to end (left out); drop = a stage ran backwards by more than 5 min (left out).");
if (flag("--daily")) for (const k of dayKeys) table(k, out.days[k]);
table(dayKeys.length > 1 ? `${dayKeys[0]} to ${dayKeys[dayKeys.length - 1]}` : dayKeys[0] || "no rows", out.range);

if (flag("--write")) {
  const r = await updateStageClock(d, ADMIN_UID, { days: 14 });
  console.log(`\nwrote users/${ADMIN_UID}/syncState/stageClock: ${r.days} day(s), ${r.applications} application(s) kept (${r.added} read now), ${r.reads} reads, ${r.writes} writes (also syncState/stageClockRows)`);
} else {
  console.log("\nread-only: nothing written (add --write to store the page's doc)");
}
process.exit(0);
