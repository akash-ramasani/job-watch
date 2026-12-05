#!/usr/bin/env node
// clear-rate-limit-errors.mjs — remove "HTTP 429" from feeds' lastError.
//
// A 429 is the board host refusing the caller for asking too often, not a
// broken board; the sync stopped recording it on 2026-12-05 (lib/hostBudget.cjs).
// This clears the ones recorded before, so the Feeds page's "Needs attention"
// list shows real failures only. Dry run unless --write.
//
// Usage: node scripts/clear-rate-limit-errors.mjs [--write]
import { db, ADMIN_UID } from "../worker/lib/firestore.mjs";

const write = process.argv.includes("--write");
const d = await db();
const col = d.collection("users").doc(ADMIN_UID).collection("feeds");
const snap = await col.get();
const hit = snap.docs.filter((x) => /\bHTTP 429\b/.test(String(x.data().lastError || "")) && !x.data().archivedAt);
const by = {};
for (const x of hit) { const s = String(x.data().source || "?").toLowerCase(); by[s] = (by[s] || 0) + 1; }
console.log(`${hit.length} feed(s) with a 429 as lastError:`, by);
if (!write) { console.log("dry run: nothing changed (add --write)"); process.exit(0); }
const bw = d.bulkWriter();
for (const x of hit) bw.update(x.ref, { lastError: null });
await bw.close();
console.log(`cleared ${hit.length}`);
process.exit(0);
