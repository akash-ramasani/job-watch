// Per-company repetition: which paragraphs repeat across a company's postings, how much text that is, and where it sits.
import { each, HOSTS, blocks, isHeading, norm, pct, quant, top } from "./lib.mjs"; import { classify } from "./classes.mjs";
const out = {};
for (const host of ["greenhouse", "ashby"]) {
  const boards = new Map();
  await each(host, (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = { jobs: [] })); if (b.jobs.length < 400) b.jobs.push(blocks(j.h || "").map((x) => ({ t: x.text, h: isHeading(x), li: x.li, cls: x.cls }))); });
  const S = { boards: 0, jobs: 0, repShare: [], repTop: [], repBottom: [], repMiddle: 0, repChars: 0, chars: 0, liRep: 0, liRepChars: 0, wrapperRep: 0, nonWrapperRep: 0, underKind: new Map(), repUnderRoleKinds: 0, ex: [] };
  for (const [key, b] of boards) { if (b.jobs.length < 5) continue; S.boards++;
    const cnt = new Map(); for (const job of b.jobs) for (const t of new Set(job.filter((x) => !x.h && x.t.length >= 60).map((x) => x.t))) cnt.set(t, (cnt.get(t) || 0) + 1);
    const thr = Math.max(3, Math.ceil(b.jobs.length * 0.5));
    for (const job of b.jobs) { S.jobs++; let tot = 0, rep = 0, first = -1, last = -1, kind = null; const n = job.length;
      job.forEach((x, i) => { if (x.h) { kind = classify(norm(x.t).replace(/[: ]+$/, "")); return; } tot += x.t.length;
        if (x.t.length >= 60 && cnt.get(x.t) >= thr) { rep += x.t.length; if (first < 0) first = i; last = i; if (x.li) { S.liRep++; S.liRepChars += x.t.length; }
          if (/content-(intro|conclusion|pay)/.test(x.cls)) S.wrapperRep += x.t.length; else S.nonWrapperRep += x.t.length;
          S.underKind.set(kind || "(none/unknown)", (S.underKind.get(kind || "(none/unknown)") || 0) + x.t.length);
          if (["responsibilities", "requirements", "preferred", "role", "eligibility", "logistics", "team"].includes(kind)) { S.repUnderRoleKinds += x.t.length; if (S.ex.length < 14 && Math.random() < 0.002) S.ex.push(`${key} [${kind}] ${x.t.slice(0, 110)}`); } } });
      if (tot) { S.repShare.push(rep / tot); S.repChars += rep; S.chars += tot; } }
  }
  out[host] = { boardsWith5plus: S.boards, jobs: S.jobs, repeatedShareOfText: { mean: pct(S.repChars, S.chars), p50: +(quant(S.repShare, 0.5) * 100).toFixed(0), p90: +(quant(S.repShare, 0.9) * 100).toFixed(0) },
    ofRepeatedText: { insideGreenhouseWrappers: pct(S.wrapperRep, S.repChars), outsideWrappers: pct(S.nonWrapperRep, S.repChars), isBulletPoints: pct(S.liRepChars, S.repChars) },
    repeatedTextSitsUnder: Object.fromEntries(top(S.underKind, 14).map(([k, v]) => [k, pct(v, S.repChars)])), repeatedButUnderJobKinds: pct(S.repUnderRoleKinds, S.repChars), examples: S.ex };
}
console.log(JSON.stringify(out, null, 1));
