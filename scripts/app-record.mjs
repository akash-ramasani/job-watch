#!/usr/bin/env node
// app-record.mjs — read the saved record of an application attempt
// (functions/lib/apply/appRecords.cjs): what the page asked, what JobWatch
// answered, what each field took, the check before Submit, the result, and
// the page as it stood at the end.
//
// Usage:
//   node scripts/app-record.mjs                  # the 15 newest records
//   node scripts/app-record.mjs neuralink        # the newest record for a company
//   node scripts/app-record.mjs neuralink --all  # every record for it, newest first (list)
//   node scripts/app-record.mjs <path> --json    # one record as raw JSON
//   add --fields to print every field on the page with its value

import zlib from "node:zlib";
import { bucket, ADMIN_UID } from "../worker/lib/firestore.mjs";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const term = args.find((a) => !a.startsWith("--")) || "";
const b = await bucket();

async function list(prefix) {
  const [files] = await b.getFiles({ prefix });
  return files.map((f) => ({ name: f.name, at: f.metadata.timeCreated, company: f.metadata.metadata?.company || "", status: f.metadata.metadata?.status || "" }))
    .sort((x, y) => (x.at < y.at ? 1 : -1));
}
async function read(name) {
  const [buf] = await b.file(name).download({ decompress: false });
  return JSON.parse((buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString("utf8"));
}
const short = (v, n = 160) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s && s.length > n ? `${s.slice(0, n)}…` : s || ""; };

if (term.startsWith("applicationRecords/")) {
  const r = await read(term);
  if (flag("--json")) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
  print(term, r);
  process.exit(0);
}
const all = await list(`applicationRecords/${ADMIN_UID}/`);
const hits = term ? all.filter((f) => `${f.company} ${f.name}`.toLowerCase().includes(term.toLowerCase())) : all;
if (!hits.length) { console.log("no records", term ? `for "${term}"` : "yet"); process.exit(0); }
if (!term || flag("--all")) {
  for (const f of hits.slice(0, term ? 100 : 15)) console.log(`${f.at.slice(0, 19)}  ${f.status.padEnd(16)} ${f.company.padEnd(28)} ${f.name}`);
  process.exit(0);
}
const r = await read(hits[0].name);
if (flag("--json")) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
print(hits[0].name, r);

function print(name, r) {
  console.log(name);
  console.log(`${r.meta?.companyName || "?"} | ${r.meta?.jobTitle || "?"} | ${r.meta?.source || ""} | ext ${r.extensionVersion}`);
  console.log(`${r.startedAt} -> ${r.endedAt} | ${r.reason} | ${r.outcome?.status || ""} ${r.outcome?.note || ""}`);
  console.log(`url: ${r.snapshot?.url || r.meta?.applyUrl || r.meta?.url || ""}`);
  console.log(`\n${r.entries.length} steps${r.dropped ? ` (+${r.dropped} not kept: size cap)` : ""}:`);
  const t0 = r.entries[0]?.t || 0;
  for (const e of r.entries) {
    const d = e.data || {};
    const what = e.dir === "in"
      ? [d.action, d.event, d.status, d.note, d.id || d.path, d.value != null && typeof d.value !== "object" ? `= ${short(d.value, 80)}` : ""].filter(Boolean).join(" ")
      : [d.ok === false ? `FAILED ${d.error || ""}` : d.ok ? "ok" : "", d.result ? short(d.result, 120) : "", d.data?.fills ? `${d.data.fills.length} fills, ${d.data.review?.length || 0} for you` : "", d.issues ? `${d.issues.length} issues` : ""].filter(Boolean).join(" ");
    console.log(`  +${String(Math.round((e.t - t0) / 1000)).padStart(4)}s ${e.dir === "in" ? "->" : "<-"} ${e.type.padEnd(22)} ${short(what, 150)}`);
  }
  if (r.snapshot?.fields && flag("--fields")) {
    console.log(`\nfields on the page at the end (${r.snapshot.fields.length}):`);
    for (const f of r.snapshot.fields) console.log(`  ${f.required ? "*" : " "}${f.invalid ? "!" : " "} ${short(f.label, 70).padEnd(72)} ${short(f.value, 80)}`);
  } else if (r.snapshot?.fields) console.log(`\n(${r.snapshot.fields.length} fields saved; add --fields to see them)`);
}
