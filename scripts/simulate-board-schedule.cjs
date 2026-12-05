#!/usr/bin/env node
// simulate-board-schedule.cjs — replay real posting times through the board
// schedule (functions/lib/boardSchedule.cjs) and report what it costs and how
// fresh it is. Reads two JSON snapshots: jobs ({ id: { t, src } }, id =
// "source|feedId|...") and scores ({ id: score }). Rates are learned from the
// first part of the period and the rest is replayed in 2-minute runs.
//
// Usage: node scripts/simulate-board-schedule.cjs <jobs.json> <scores.json> [--boards 1757] [--min-score 40]
//          [--history <apps.json>] [--split 0.5] [--score-weight lin|sq|step]
//
// --split: the share of the period used for learning (0.5). A change to the
//   schedule is worth keeping only if it also wins at 0.4 and 0.6: the data is
//   four days, and moving the split alone moves "within 2 minutes" by 5 to 10
//   points at a budget of 250 or 400.
// --score-weight: count a posting by how well it matches instead of as 1
//   (lin: score/60, sq: its square, step: 1 from 60 and 0.5 below), in the
//   starting rates and in what each read reports. Tried 2026-12-05 and not
//   kept (lib/boardSchedule.cjs, "Tried and not kept"). With it, a second line
//   shows the postings scoring 60 or more.
const path = require("path");
const S = require(path.join(__dirname, "..", "functions", "lib", "boardSchedule.cjs"));
const [jobsFile, scoresFile] = process.argv.slice(2);
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : d; };
const BOARDS = arg("--boards", 1757), MIN_SCORE = arg("--min-score", 40), RUN = 2 * 60 * 1000;
const SPLIT = Math.min(0.9, Math.max(0.1, arg("--split", 0.5)));
const SW = (() => { const i = process.argv.indexOf("--score-weight"); return i > 0 ? String(process.argv[i + 1]) : ""; })();
const wOf = (s) => (SW === "lin" ? s / 60 : SW === "sq" ? (s / 60) ** 2 : SW === "step" ? (s >= 60 ? 1 : 0.5) : 1);
const J = require(path.resolve(jobsFile)), SC = require(path.resolve(scoresFile));
const ev = [];
for (const [id, j] of Object.entries(J)) { if (!id.startsWith("greenhouse|") || !j.t || !(SC[id] >= MIN_SCORE)) continue; ev.push({ f: id.split("|")[1], t: j.t, s: SC[id] }); }
ev.sort((a, b) => a.t - b.t);
const t0 = ev[0].t, t1 = ev[ev.length - 1].t, split = t0 + (t1 - t0) * SPLIT;
const feeds = [...new Set(ev.map((e) => e.f))];
while (feeds.length < BOARDS) feeds.push(`quiet${feeds.length}`); // boards with no matching posting
const q = (v, p) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(p * (s.length - 1))] : 0; };
console.log(`${ev.length} matching postings on ${new Set(ev.map((e) => e.f)).size} of ${feeds.length} boards; learning ${new Date(t0).toISOString().slice(0, 16)} to ${new Date(split).toISOString().slice(0, 16)}, replaying to ${new Date(t1).toISOString().slice(0, 16)}`);
// --history <apps.json>: applications ([{ jobId, startedAt }]) before the replay, as a longer record of matching postings per board.
const histFile = (() => { const i = process.argv.indexOf("--history"); return i > 0 ? process.argv[i + 1] : null; })();
const hist = {}; let histDays = 0;
if (histFile) {
  const A = require(path.resolve(histFile)); let first = Infinity;
  for (const a of A) { const t = Date.parse(a.startedAt || ""); if (!t || t >= split || !String(a.jobId || "").startsWith("greenhouse|")) continue; const f = a.jobId.split("|")[1]; hist[f] = (hist[f] || 0) + 1; first = Math.min(first, t); }
  histDays = Math.min(45, (split - first) / 864e5);
  console.log(`history: ${Object.values(hist).reduce((a, b) => a + b, 0)} applications on ${Object.keys(hist).length} boards over ~${histDays.toFixed(0)} days`);
}
function run({ budget, maxAgeMs = null, all = false }) {
  const seed = {}; for (const e of ev) if (e.t < split) seed[e.f] = (seed[e.f] || 0) + wOf(e.s);
  const days = (split - t0) / 864e5;
  for (const f of Object.keys(hist)) { const r = hist[f] / histDays * days; if (r > (seed[f] || 0)) seed[f] = r; }
  const st = {}; let k = 0;
  for (const f of feeds) st[f] = { ok: split - (k++ % 60) * RUN, w: seed[f] ? S.seedWeight(seed[f], days) : undefined, wt: split };
  const todo = ev.filter((e) => e.t >= split); let i = 0;
  const waiting = {}; const delays = []; const reads = []; const high = [];
  for (let now = split + RUN; now <= t1 + 3 * 3600e3; now += RUN) {
    while (i < todo.length && todo[i].t <= now) { (waiting[todo[i].f] ||= []).push(todo[i]); i++; }
    const b = budget;
    const pick = all ? feeds.slice(0, budget) : S.pickBoards(feeds, (id) => st[id], b, now, maxAgeMs ? { maxAgeMs } : {});
    reads.push(pick.length);
    for (const f of pick) {
      const w = waiting[f] || []; for (const e of w) { delays.push((now - e.t) / 60000); if (e.s >= 60) high.push((now - e.t) / 60000); } delete waiting[f];
      st[f] = { ...S.observe(st[f], w.reduce((a, e) => a + wOf(e.s), 0), now), ok: now };
    }
  }
  const left = Object.values(waiting).reduce((a, b) => a + b.length, 0);
  const avg = reads.reduce((a, b) => a + b, 0) / reads.length;
  const within = (m) => Math.round(100 * delays.filter((d) => d <= m).length / (delays.length + left));
  const hi = (m) => Math.round(100 * high.filter((d) => d <= m).length / Math.max(1, high.length));
  return `budget ${String(budget).padStart(4)} | reads/run avg ${avg.toFixed(0).padStart(4)} max ${Math.max(...reads)} | found within 2 min ${within(2)}%, 4 min ${within(4)}%, 10 min ${within(10)}%, 60 min ${within(60)}% | median ${q(delays, 0.5).toFixed(1)} min, p90 ${q(delays, 0.9).toFixed(0)} min, p99 ${q(delays, 0.99).toFixed(0)} min`
    + (SW && !all ? `\n            | scoring 60+ (${high.length}): within 2 min ${hi(2)}%, 4 min ${hi(4)}%, 10 min ${hi(10)}% | median ${q(high, 0.5).toFixed(1)} min, p90 ${q(high, 0.9).toFixed(0)} min, p99 ${q(high, 0.99).toFixed(0)} min` : "");
}
console.log("before (all boards, every run):", run({ budget: feeds.length, all: true }));
for (const budget of [150, 250, 400, 600, 1000]) console.log(run({ budget }));
