// Repeated jobs vs company text: compare counting rules.
import { each, blocks, isHeading, norm, pct, quant } from "./lib.mjs"; import { classify } from "./classes.mjs";
const baseTitle = (t) => norm(String(t || "").replace(/\(.*?\)/g, " ").split(/\s[-–—|@]\s|,/)[0]).replace(/\b(senior|sr|junior|jr|staff|principal|lead|i{1,3}|iv|v|\d+)\b/g, " ").replace(/\s+/g, " ").trim();
const JOBK = new Set(["responsibilities", "requirements", "preferred", "role"]);
const out = {};
for (const host of ["greenhouse", "ashby"]) {
  const boards = new Map();
  await each(host, (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = [])); if (b.length < 400) b.push({ title: baseTitle(j.t), dep: (j.dep || [])[0] || "", bl: blocks(j.h || "").map((x) => ({ t: x.text, h: isHeading(x), li: x.li })) }); });
  const R = { boards: 0, dupBoards: 0, jobs: 0, dupJobShare: [], rules: {} };
  const rules = { half_of_postings: (b) => ({ unit: (j, i) => i, need: (n) => Math.max(3, Math.ceil(n * 0.5)) }), half_of_distinct_titles: () => ({ unit: (j) => j.title, need: (n) => Math.max(3, Math.ceil(n * 0.5)) }),
    third_of_distinct_titles_and_2_departments: () => ({ unit: (j) => j.title, need: (n) => Math.max(3, Math.ceil(n * 0.34)), deps: 2 }) };
  for (const k of Object.keys(rules)) R.rules[k] = { rep: 0, tot: 0, jobKindRepBullets: 0, bullets: 0, boardsUsable: 0 };
  for (const [, jobs] of boards) { if (jobs.length < 5) continue; R.boards++; R.jobs += jobs.length;
    const titles = new Set(jobs.map((j) => j.title)); const dup = 1 - titles.size / jobs.length; R.dupJobShare.push(dup); if (dup >= 0.3) R.dupBoards++;
    for (const [name, mk] of Object.entries(rules)) { const r = mk(); const units = new Map(), deps = new Map();
      jobs.forEach((j, i) => { for (const t of new Set(j.bl.filter((x) => !x.h && x.t.length >= 60).map((x) => x.t))) { let s = units.get(t); if (!s) units.set(t, (s = new Set())); s.add(r.unit(j, i)); if (r.deps) { let d = deps.get(t); if (!d) deps.set(t, (d = new Set())); d.add(j.dep); } } });
      const nUnits = name === "half_of_postings" ? jobs.length : titles.size; if (nUnits < 5) continue; R.rules[name].boardsUsable++;
      const need = r.need(nUnits); const depsAll = new Set(jobs.map((j) => j.dep)).size;
      const isRep = (t) => (units.get(t)?.size || 0) >= need && (!r.deps || depsAll < 2 || (deps.get(t)?.size || 0) >= r.deps);
      for (const j of jobs) { let kind = null; for (const x of j.bl) { if (x.h) { kind = classify(norm(x.t).replace(/[: ]+$/, "")); continue; } R.rules[name].tot += x.t.length;
        const rep = x.t.length >= 60 && isRep(x.t); if (rep) R.rules[name].rep += x.t.length;
        if (x.li && JOBK.has(kind) && x.t.length >= 60) { R.rules[name].bullets++; if (rep) R.rules[name].jobKindRepBullets++; } } } } }
  out[host] = { boards: R.boards, jobs: R.jobs, boardsWhere30pctOfPostingsShareATitle: R.dupBoards, sameTitleShare: { p50: +quant(R.dupJobShare, 0.5).toFixed(2), p90: +quant(R.dupJobShare, 0.9).toFixed(2) },
    rules: Object.fromEntries(Object.entries(R.rules).map(([k, v]) => [k, { boardsItCanJudge: v.boardsUsable, textSetAside: pct(v.rep, v.tot), jobBulletsWronglySetAside: pct(v.jobKindRepBullets, v.bullets) }])) };
}
console.log(JSON.stringify(out, null, 1));
