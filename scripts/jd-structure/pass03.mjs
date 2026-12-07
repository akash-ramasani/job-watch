// Heading vocabulary across all postings.
import fs from "node:fs"; import { each, HOSTS, blocks, isHeading, norm, top, pct } from "./lib.mjs";
const freq = new Map(), boardsFor = new Map(); let jobs = 0, heads = 0; const perHost = {};
for (const host of HOSTS) { perHost[host] = { jobs: 0, heads: 0 };
  await each(host, (j) => { jobs++; perHost[host].jobs++;
    const html = host === "lever" ? [j.h, ...(j.lists || []).map((l) => `<h3>${l.text}</h3>${l.content}`), j.add].filter(Boolean).join("\n") : j.h || "";
    const seen = new Set();
    for (const b of blocks(html)) { if (!isHeading(b)) continue; const k = norm(b.text).replace(/[: ]+$/, ""); if (!k || k.length < 3 || seen.has(k)) continue; seen.add(k); heads++; perHost[host].heads++;
      freq.set(k, (freq.get(k) || 0) + 1); let s = boardsFor.get(k); if (!s) boardsFor.set(k, (s = new Set())); if (s.size < 400) s.add(host + ":" + j.b); } }); }
const list = [...freq.entries()].map(([k, n]) => ({ k, n, boards: boardsFor.get(k).size })).filter((x) => x.boards >= 3).sort((a, b) => b.n - a.n);
fs.writeFileSync("headings.json", JSON.stringify(list));
const cum = (n) => pct(list.slice(0, n).reduce((a, x) => a + x.n, 0), heads);
console.log(JSON.stringify({ jobs, headingUses: heads, distinct: freq.size, usedBy3plusBoards: list.length, coverage: { top50: cum(50), top200: cum(200), top1000: cum(1000), all3plus: cum(list.length) } }));
console.log(list.slice(0, 130).map((x) => `${x.n}|${x.boards}|${x.k}`).join("\n"));
