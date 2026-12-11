#!/usr/bin/env node
// The nightly location check (scripts/nightly-audit/PROMPT.md): every location string the feed met in the last
// 24 hours that today's rules read in a doubtful way, and the jobs kept out of the feed and why.
//
//   node scripts/location-audit.mjs            the last 24 hours
//   node scripts/location-audit.mjs --hours 48
//
// Doubtful: the tailored resume's city fell back to San Francisco for a job that is not remote or US-wide, a state
// stood for its main city, a city came from the description, the job was kept as US with no US place or wording
// ("remote-or-unnamed"), or the job was kept out as abroad. Each line is a location string as the board wrote it,
// with how often it was seen and what the rules made of it.
import { createRequire } from "node:module";
import { db as dbf, ADMIN_UID } from "../worker/lib/firestore.mjs";

const require = createRequire(import.meta.url);
const I = require("../functions/index.js").__internals;

const hours = Number(process.argv[process.argv.indexOf("--hours") + 1]) || 24;
const since = new Date(Date.now() - hours * 3600e3);
const db = await dbf();

// Jobs that came in since then.
const snap = await db.collection(`users/${ADMIN_UID}/jobs`).where("firstSeenAt", ">=", since).select("locationName", "locationTokens", "title", "companyName", "isRemote", "countries", "place").get();
const groups = new Map();
const byWhy = {};
for (const d of snap.docs) {
  const j = d.data();
  if (!j.locationName) continue;
  const p = I.placeOfJob({ ...j, locationTokens: Array.isArray(j.locationTokens) && j.locationTokens.length ? j.locationTokens : I.extractLocationTokens(j.locationName), fullDescription: null });
  byWhy[p.why] = (byWhy[p.why] || 0) + 1;
  const doubt = !p.inUS ? "now kept out" : /no US city parsed|no location/.test(p.cityWhy) ? "resume city: San Francisco (no US city read)" : /state only/.test(p.cityWhy) ? "resume city: a state's main city" : p.why === "remote-or-unnamed" && !/remote/i.test(j.locationName) ? "kept as US with no US place or wording" : "";
  if (!doubt) continue;
  const key = `${doubt}|${j.locationName}`;
  const g = groups.get(key) || { doubt, loc: j.locationName, n: 0, got: p.display, why: p.why, example: `${j.companyName || "?"} | ${String(j.title || "").trim()}` };
  g.n += 1;
  groups.set(key, g);
}

// Jobs kept out of the feed (counts per day, and the strings), from the sync.
const drops = (await db.doc(`users/${ADMIN_UID}/syncState/drops`).get()).data() || {};
const days = Object.keys(drops.days || {}).sort().slice(-2);
const samples = days.flatMap((d) => (drops.samples?.[d] || []));

console.log(`Location check, last ${hours} h: ${snap.size} new jobs`);
console.log(`  how they were placed: ${JSON.stringify(byWhy)}`);
for (const d of days) console.log(`  kept out on ${d}: ${JSON.stringify(drops.days[d])}`);
const list = [...groups.values()].sort((a, b) => a.doubt.localeCompare(b.doubt) || b.n - a.n);
console.log(`\nDoubtful readings (${list.length}):`);
for (const g of list) console.log(`  [${g.doubt}] ${JSON.stringify(g.loc)} x${g.n} -> ${g.got} (${g.why}) e.g. ${g.example}`);
console.log(`\nLocations kept out as abroad or not US (${samples.length}):`);
const seen = new Set();
for (const s of samples) {
  const k = `${s.w}|${s.l}`;
  if (seen.has(k)) continue;
  seen.add(k);
  console.log(`  [${s.w}] ${JSON.stringify(s.l)}${s.e ? `  because: ${s.e}` : ""}`);
}
process.exit(0);
