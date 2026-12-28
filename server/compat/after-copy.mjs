// After a copy of Firestore has been loaded (server/compat/load.mjs), and before anyone uses it:
//   node server/compat/after-copy.mjs [--dry]
// Links to files that point at Firebase Storage (a profile's avatarUrl and resumeUrl, a resume's resumeUrl) are
// pointed at this API instead: /files/<path>?token=<the file's own download token>, which scripts/aws/copy-storage.mjs
// carried over with the file. Safe to run again: a link already rewritten is left alone.
import { createRequire } from "node:module";
import { readConfig } from "../lib/config.mjs";
import { makePool } from "../lib/db.mjs";

const require = createRequire(import.meta.url);
const { Firestore, pgDriver } = require("./firestore.cjs");
const dry = process.argv.includes("--dry");
const cfg = readConfig();
const pool = await makePool(cfg, { max: 2, name: "jobwatch-after-copy" });
const db = new Firestore(pgDriver(pool));

/** https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<path, percent-encoded>?alt=media&token=<t> -> this API's address for the same file */
export function rewritten(url, publicUrl) {
  const m = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/([^?]+)(?:\?(.*))?$/.exec(String(url || ""));
  if (!m) return null;
  const key = decodeURIComponent(m[1]);
  const token = new URLSearchParams(m[2] || "").get("token") || "";
  const path = key.split("/").map(encodeURIComponent).join("/");
  return `${publicUrl}/files/${path}${key.startsWith("avatars/") || !token ? "" : `?token=${encodeURIComponent(token)}`}`; // avatars are public
}

const rows = await pool.query("select path from docs where (parent = 'users' or parent like 'users/%/resume') and data::text like '%firebasestorage.googleapis.com%'");
const out = [];
for (const { path } of rows.rows) {
  const snap = await db.doc(path).get();
  const change = {};
  for (const [k, v] of Object.entries(snap.data())) { const to = typeof v === "string" ? rewritten(v, cfg.publicUrl) : null; if (to) change[k] = to; }
  if (!Object.keys(change).length) continue;
  if (!dry) await db.doc(path).update(change);
  out.push({ doc: path.replace(/users\/[A-Za-z0-9]+/, "users/…"), fields: Object.keys(change), to: Object.values(change).map((u) => u.replace(/token=[^&]+/, "token=…").replace(/files\/([a-zA-Z]+)\/[^/?]+/, "files/$1/…")) });
}
console.log(JSON.stringify({ dry, changed: out.length, docs: out }, null, 1));
await pool.end();
