// One-off: start each company's counts (users/{uid}/jdProfiles/{feedId}) from the downloaded corpus,
// so the job field works from the first posting instead of after a company's fifth new title.
// Usage: node scripts/jd-structure/seed-profiles.mjs <corpus-dir> [--write]
import fs from "node:fs"; import zlib from "node:zlib"; import path from "node:path"; import { createRequire } from "node:module";
const require = createRequire(new URL("../../functions/", import.meta.url));
const admin = require("firebase-admin"); const jd = require("./lib/jdExtract.cjs");
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(fs.readFileSync(new URL("../../worker/service-account.json", import.meta.url), "utf8"))) });
const db = admin.firestore(); const UID = "7Tojjo8l5PZIYctPmdwncf7PC133";
const dir = process.argv[2]; const write = process.argv.includes("--write");
const KEY = { greenhouse: (u) => /boards\/([^/?#]+)/.exec(u)?.[1] || /greenhouse\.io\/(?:embed\/job_board\?for=)?([^/?#&]+)/.exec(u)?.[1], ashby: (u) => /job-board\/([^/?#]+)/.exec(u)?.[1] || /ashbyhq\.com\/([^/?#]+)/.exec(u)?.[1], lever: (u) => /lever\.co\/(?:v0\/postings\/)?([^/?#]+)/.exec(u)?.[1] };
const hostOf = (s) => (s.includes("greenhouse") ? "greenhouse" : s.startsWith("ashby") ? "ashby" : s === "lever" ? "lever" : "other");
const feeds = (await db.doc(`users/${UID}/aggregations/feedList`).get()).data().feeds; const byKey = new Map();
for (const [id, f] of Object.entries(feeds)) { const src = String(f.source || ""), host = hostOf(src); const k = host === "other" ? `${src}:${String(f.url).replace(/^https?:\/\//, "").slice(0, 80)}` : `${host}|${KEY[host](String(f.url))}`; if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push({ id, source: src, companyName: f.company || f.companyName || null }); }
const states = new Map(); const stat = {};
async function each(file, fn) { const s = fs.createReadStream(path.join(dir, file)).pipe(zlib.createGunzip()); s.setEncoding("utf8"); let buf = ""; for await (const c of s) { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l) fn(JSON.parse(l)); } } if (buf) fn(JSON.parse(buf)); }
for (const host of ["greenhouse", "ashby", "lever", "other"]) {
  const st = (stat[host] = { postings: 0, unmatched: 0 });
  await each(`corpus-${host}.jsonl.gz`, (j) => { st.postings++; const k = host === "other" ? j.b : `${host}|${j.b}`; if (!byKey.has(k)) { st.unmatched++; return; }
    const parts = host === "greenhouse" ? [{ html: jd.decode(j.h || "") }] : host === "lever" ? [{ html: j.h }, ...(j.lists || []).map((l) => ({ head: l.text, html: `<ul>${l.content || ""}</ul>` })), { html: j.add }] : host === "other" ? j.parts : [{ html: j.h }];
    let s = states.get(k); if (!s) states.set(k, (s = jd.loadState(null))); jd.observe(s, j.t, parts.filter((p) => p && p.html)); });
}
let docs = 0, canCount = 0, maxBytes = 0; const now = admin.firestore.Timestamp.now(); const bw = db.bulkWriter();
for (const [k, s] of states) { const saved = jd.saveState(s); maxBytes = Math.max(maxBytes, saved.counts.length + saved.titles.length); if (s.titles.size >= 5) canCount++;
  for (const f of byKey.get(k)) { docs++; if (write) bw.set(db.doc(`users/${UID}/jdProfiles/${f.id}`), { ...saved, source: f.source, companyName: f.companyName, seededAt: now, updatedAt: now }); } }
if (write) await bw.close();
console.log(JSON.stringify({ feeds: Object.keys(feeds).length, stat, companies: states.size, docs, canCount, maxBytes, written: write }));
process.exit(0);
