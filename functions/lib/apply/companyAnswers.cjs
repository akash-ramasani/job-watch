// companyAnswers.cjs — what the AI picked for one company's choice questions, reused on that company's next form.
//
// The 2026-12-09 Workday audit: 1,616 questions went to the AI, most of them the same question of the same company
// with the same options, answered the same way every time (Comcast's seven, 25 times each; U.S. Bank's and Booz
// Allen's government and family questions, 13 each). The first pick is kept under
// users/{uid}/companyAnswers/{company} and the next form with that question and those options takes it without the
// AI, so the company sees one answer. Kept for 45 days.
//
// Never kept: legal status (work authorization, sponsorship, visa, citizenship, export control, clearance: those
// come from the Profile only), self-identification (gender, race, veteran, disability), and anything about this one
// job (why, describe, salary). Only choice questions: their answer is one of the options, checked again on reuse.

const crypto = require("node:crypto");

const TTL_MS = 45 * 24 * 3600 * 1000;
const NEVER = /authori[sz]|sponsor|\bvisa\b|immigra|citizen|permanent resident|green card|work permit|residen(cy|t) permit|\bu\.?s\.? person|export|\bitar\b|\bear\b|clearance|gender|\bsex\b|race|ethnic|hispanic|latin|veteran|military|disabilit|pronoun|orientation|transgender|salary|compensation|\bpay\b|\bwhy\b|describe|explain|cover letter|years of experience|how many years/i;

const norm = (s) => String(s || "").replace(/[*✱]/g, " ").replace(/[’']/g, "'").replace(/\s+/g, " ").trim().toLowerCase().replace(/[\s:?.]+$/, "");
const companyKey = (name) => norm(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100);
const optionsOf = (q) => ((q.fields?.[0]?.values) || []).map((o) => norm(o.label)).filter(Boolean).sort();
const keyOf = (q) => `a${crypto.createHash("sha1").update(`${norm(q.label)}|${optionsOf(q).join("|")}`).digest("hex").slice(0, 20)}`;

/** May this question's answer be kept for the company? */
function keepable(q) {
  const label = `${q.label || ""} ${q.description || ""}`;
  return !!q.label && optionsOf(q).length >= 2 && !NEVER.test(label);
}

/** The company's kept answers: key -> { label, answer, values?, at }. {} when none or unreadable. */
async function load(db, uid, companyName) {
  const id = companyKey(companyName);
  if (!db || !uid || !id) return {};
  try {
    const snap = await db.collection("users").doc(uid).collection("companyAnswers").doc(id).get();
    const all = (snap.exists ? snap.data()?.answers : null) || {};
    const now = Date.now();
    return Object.fromEntries(Object.entries(all).filter(([, v]) => v && now - Number(v.at || 0) < TTL_MS));
  } catch (_) {
    return {};
  }
}

/**
 * The kept answer for this question as a fill, or null: the same label and options, an answer that is still one of
 * the options (every one, for a multi-select).
 */
function recall(kept, q) {
  if (!keepable(q)) return null;
  const k = kept[keyOf(q)];
  if (!k) return null;
  const opts = (q.fields?.[0]?.values) || [];
  const find = (a) => opts.find((o) => norm(o.label) === norm(a));
  if (Array.isArray(k.values)) {
    const found = k.values.map(find);
    return found.every(Boolean) ? { values: found.map((o) => o.label) } : null;
  }
  if (/^(yes|no)$/i.test(String(k.answer || "")) && !opts.length) return { value: k.answer };
  const o = find(k.answer);
  return o ? { value: o.label } : null;
}

/** Keep the AI's picks for the company (fills with source "ai" whose question is keepable). */
async function save(db, uid, companyName, picks) {
  const id = companyKey(companyName);
  const rows = (picks || []).filter(({ q, fill }) => q && fill && keepable(q) && (fill.value != null || Array.isArray(fill.values)));
  if (!db || !uid || !id || !rows.length) return 0;
  const answers = {};
  for (const { q, fill } of rows) {
    answers[keyOf(q)] = { label: String(q.label).slice(0, 300), ...(Array.isArray(fill.values) ? { values: fill.values.map(String) } : { answer: String(fill.value).slice(0, 300) }), at: Date.now() };
  }
  try {
    await db.collection("users").doc(uid).collection("companyAnswers").doc(id).set({ companyName: String(companyName).slice(0, 120), answers }, { merge: true });
    return rows.length;
  } catch (_) {
    return 0;
  }
}

module.exports = { load, recall, save, keepable, keyOf, companyKey };
