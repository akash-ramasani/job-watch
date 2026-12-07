import fs from "node:fs"; import { classify } from "./classes.mjs"; import { pct } from "./lib.mjs";
const list = JSON.parse(fs.readFileSync("headings.json", "utf8")); const tot = list.reduce((a, x) => a + x.n, 0);
const by = {}; const unk = [];
for (const x of list) { const c = classify(x.k); if (c) { by[c] = by[c] || { uses: 0, distinct: 0, ex: [] }; by[c].uses += x.n; by[c].distinct++; if (by[c].ex.length < 6) by[c].ex.push(x.k); } else unk.push(x); }
console.log(JSON.stringify(Object.fromEntries(Object.entries(by).sort((a, b) => b[1].uses - a[1].uses).map(([k, v]) => [k, { pctOfHeadingUses: pct(v.uses, tot), distinctHeadings: v.distinct }]))));
console.log("unclassified:", pct(unk.reduce((a, x) => a + x.n, 0), tot) + "% of uses,", unk.length, "distinct");
console.log(unk.slice(0, 70).map((x) => `${x.n}|${x.boards}|${x.k}`).join("\n"));
