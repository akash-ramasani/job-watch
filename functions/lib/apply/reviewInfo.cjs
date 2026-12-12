// reviewInfo.cjs — what the extension's "Review first" window needs beside a computed application (2026-12-12).
//
// A computed application says what goes in each box: fills [{ path | name, label, kind, value | values }] and the
// questions left for the person, review [{ label, note, path }]. To let the person change an answer by hand before
// anything is filled, the window also needs what the form offers: a choice question's own options, its help text,
// and for a question left open, what kind of box it is. withReviewInfo adds those, from the same questions the
// answers were computed from:
//
//   fill:   + options? [label], help?, required
//   review: + kind, options? [label], help?, required
//
// Only for a request that asks for it (prepare*Application { review: true }): auto-apply's package is unchanged.
// A choice fill whose options are not known (Greenhouse's School / Degree / Discipline lists, a location search)
// gets none, and the window shows it without a control to change it.

const CHOICE = new Set(["select", "multiselect", "boolean"]);
const MAX_OPTIONS = 400;

const clean = (s, n) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").replace(/ ([.,;:!?])/g, "$1").trim().slice(0, n);
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Greenhouse's EEOC and demographic sections in the shape of its questions ({ label, required, fields: [{ values }] }),
 * so their fills (which carry a label and no field name) find their options.
 */
function greenhouseExtraQuestions(form) {
  const out = [];
  for (const q of form?.location_questions || []) out.push(q);
  for (const section of form?.compliance || []) for (const q of section?.questions || []) out.push(q);
  for (const q of form?.demographic_questions?.questions || []) {
    out.push({ label: q.label, required: !!q.required, fields: [{ name: "", type: q.type || "multi_value_single_select", values: (q.answer_options || []).map((o) => ({ label: o.label, value: o.label })) }] });
  }
  return out;
}

/** Each field of each question, by its name or path and (first field only) by the question's label. */
function indexQuestions(questions, fieldKind) {
  const byKey = new Map();
  const byLabel = new Map();
  for (const q of Array.isArray(questions) ? questions : []) {
    const fields = Array.isArray(q?.fields) ? q.fields : [];
    fields.forEach((f, i) => {
      if (!f) return;
      const kind = fieldKind(f);
      let options = (Array.isArray(f.values) ? f.values : []).map((v) => clean(v && typeof v === "object" ? v.label : v, 300)).filter(Boolean);
      options = [...new Set(options)].slice(0, MAX_OPTIONS);
      if (kind === "boolean" && !options.length) options = ["Yes", "No"];
      const info = { kind, required: !!q.required, help: clean(q.description, 600), options };
      for (const key of [f.name, i === 0 ? q.path : ""]) if (key && !byKey.has(String(key))) byKey.set(String(key), info);
      if (i === 0 && q.label && !byLabel.has(norm(q.label))) byLabel.set(norm(q.label), info);
    });
  }
  return { byKey, byLabel };
}

/** The options to offer for a choice answer: only a list that holds what was chosen (else it is another question's). */
function optionsFor(info, chosen) {
  if (!info?.options?.length) return null;
  const have = new Set(info.options.map(norm));
  return chosen.every((v) => have.has(norm(v))) ? info.options : null;
}

/**
 * Adds the review window's details to a computed application, in place. `questions`: every question the form asks,
 * in the engine's shape ({ label, description, required, path?, fields: [{ name, type, values: [{ label, value }] }] }).
 */
function withReviewInfo(pkg, questions, fieldKind) {
  if (!pkg || typeof fieldKind !== "function") return pkg;
  const { byKey, byLabel } = indexQuestions(questions, fieldKind);
  const find = (key, label) => (key && byKey.get(String(key))) || (label && byLabel.get(norm(label))) || null;
  for (const f of Array.isArray(pkg.fills) ? pkg.fills : []) {
    const info = find(f.path || f.name, f.label);
    if (!info) continue;
    if (f.required === undefined) f.required = info.required;
    if (info.help && !f.help) f.help = info.help;
    if (!CHOICE.has(f.kind)) continue;
    const chosen = f.kind === "multiselect" ? (Array.isArray(f.values) ? f.values : f.value != null ? [f.value] : []) : (f.value != null && f.value !== "" ? [f.value] : []);
    const options = optionsFor(info, chosen);
    if (options) f.options = options;
  }
  for (const r of Array.isArray(pkg.review) ? pkg.review : []) {
    const info = find(r.path, r.label);
    if (!info) continue;
    r.kind = info.kind === "unknown" ? "text" : info.kind;
    r.required = info.required;
    if (info.help) r.help = info.help;
    if (CHOICE.has(info.kind) && info.options.length) r.options = info.options;
  }
  pkg.reviewInfo = true;
  return pkg;
}

module.exports = { withReviewInfo, greenhouseExtraQuestions, indexQuestions };
