/**
 * functions/lib/resumeTex.cjs
 *
 * A tailored resume the resume prompt writes as LaTeX (version 5, Dec 31 2026: the owner's final prompt, "make it
 * follow 100%"): reading the answer, checking the document against the Profile and the prompt's rules, counting the
 * compiled PDF's pages. The prompt's own words the checks hold it to: "Preserve the provided employment dates and
 * designations", "Keep the education section unchanged", "Write 5–6 impactful bullets for the current company and
 * 4–5 impactful bullets for each previous company", "Prefer one complete, well-utilized page. Use two pages only when
 * genuinely necessary".
 */
const zlib = require("node:zlib");

/** The answer's two parts: the report (JSON) between <<<REPORT and REPORT>>>, the LaTeX body between <<<TEX and TEX>>>. */
function splitTexAnswer(raw) {
  const text = String(raw || "");
  const between = (a, b) => {
    const i = text.indexOf(a);
    if (i < 0) return null;
    const j = text.indexOf(b, i + a.length);
    return text.slice(i + a.length, j < 0 ? undefined : j).trim();
  };
  let body = between("<<<TEX", "TEX>>>");
  if (!body || !body.includes("\\begin{document}")) {
    const m = text.match(/\\begin\{document\}[\s\S]*\\end\{document\}/);
    body = m ? m[0] : body;
  }
  if (body) {
    body = body.replace(/^```(?:latex|tex)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
    const i = body.indexOf("\\begin{document}");
    const j = body.lastIndexOf("\\end{document}");
    body = i >= 0 && j > i ? body.slice(i, j + "\\end{document}".length) : body;
  }
  let report = {};
  const r = between("<<<REPORT", "REPORT>>>") ?? (text.match(/\{[\s\S]*?\}(?=\s*<<<TEX)/)?.[0] || "");
  if (r) {
    const json = r.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
    try { report = JSON.parse(json); } catch {
      try { const { jsonrepair } = require("jsonrepair"); report = JSON.parse(jsonrepair(json)); } catch { report = {}; }
    }
  }
  return { body: body || "", report: report && typeof report === "object" ? report : {} };
}

/** A command's next n brace groups from position i: { args, end }, or null when they are not there. */
function braceArgs(s, i, n) {
  const args = [];
  let k = i;
  for (let a = 0; a < n; a++) {
    while (k < s.length && /\s/.test(s[k])) k++;
    if (s[k] !== "{") return null;
    let depth = 0, start = k + 1;
    for (; k < s.length; k++) {
      if (s[k] === "\\") { k++; continue; }
      if (s[k] === "{") depth++;
      else if (s[k] === "}" && --depth === 0) break;
    }
    if (depth !== 0) return null;
    args.push(s.slice(start, k));
    k++;
  }
  return { args, end: k };
}

/** LaTeX as plain words, for comparing with what the Profile says: commands dropped, escapes undone, lower case. */
function plainOf(tex) {
  return String(tex || "")
    .replace(/(?<!\\)%.*$/gm, "")
    .replace(/\\(?:href)\s*\{[^}]*\}/g, "")
    .replace(/\\([&%$#_{}])/g, "$1")
    .replace(/\\textasciitilde\{\}|\\~\{\}/g, "~")
    .replace(/---?/g, "-")
    .replace(/\\[a-zA-Z@]+\*?(\[[^\]]*\])?/g, " ")
    .replace(/[{}$|]/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9+#@.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const words = (s) => plainOf(s).replace(/[.]/g, " ").replace(/\s+/g, " ").trim();
const has = (hay, needle) => { const n = words(needle); return !n || ` ${words(hay)} `.includes(` ${n} `); };
// A heading part that is exactly this value (its words, ignoring LaTeX formatting and punctuation).
const partIs = (h, v) => !!words(v) && h.args.some((a) => words(a) === words(v));
const yearsOf = (s) => String(s || "").match(/\b(19|20)\d{2}\b/g) || [];

/**
 * What the document gets wrong against the Profile and the prompt. Each employer is the \resumeSubheading whose
 * text holds its company; its bullets are the \resumeItem lines up to the next heading or section.
 * @returns {{ problems: string[], fatal: string[], bullets: number[] }} fatal: the document cannot be sent as it is
 */
function checkResumeBody(body, { roles = [], education = [], contact = {}, isCurrent = () => false } = {}) {
  const fatal = [];
  const problems = [];
  const s = String(body || "");
  if (!s.includes("\\begin{document}") || !s.includes("\\end{document}")) fatal.push("The LaTeX body must run from \\begin{document} to \\end{document}.");
  if (/\\documentclass|\\usepackage|\\RequirePackage/.test(s)) fatal.push("The body must not load packages or a document class (\\documentclass, \\usepackage): the system's preamble already has every package the compiler holds.");
  if (/\\fontfamily|\\usefont|\\fontsize/.test(s)) fatal.push("The body must not choose other fonts (\\fontfamily, \\fontsize, \\usefont): the compiler holds only the preamble's Latin Modern fonts, in the standard sizes \\tiny to \\Huge.");
  if (/\\write18|\\openout|\\openin|\\input\b|\\include\b|\\directlua|\\ShellEscape|\\immediate/.test(s)) fatal.push("The body must not read or write files (\\input, \\include, \\write18, \\openout, \\immediate).");

  // Headings in order, with where each starts.
  const heads = [];
  const re = /\\(resumeSubheading|resumeProjectHeading|section\*?)\b/g;
  let m;
  while ((m = re.exec(s))) {
    const kind = m[1];
    const n = kind === "resumeSubheading" ? 4 : kind === "resumeProjectHeading" ? 2 : 1;
    const got = braceArgs(s, m.index + m[0].length, n);
    if (!got) continue;
    heads.push({ kind, args: got.args, at: m.index, end: got.end });
    re.lastIndex = got.end;
  }
  const itemsAfter = (h) => {
    const next = heads.find((x) => x.at > h.at);
    const seg = s.slice(h.end, next ? next.at : s.length);
    return (seg.match(/\\resumeItem\b/g) || []).length;
  };

  const subs = heads.filter((h) => h.kind === "resumeSubheading");
  const used = new Set();
  const bullets = roles.map((r, i) => {
    const company = String(r.company || "").trim();
    const title = String(r.title || "").trim();
    const h = subs.find((x) => !used.has(x) && partIs(x, company) && (!title || partIs(x, title)))
      || subs.find((x) => !used.has(x) && partIs(x, company));
    const label = [title, company].filter(Boolean).join(" at ");
    if (!h) { fatal.push(`PROFESSIONAL EXPERIENCE ${i + 1} (${label}) has no \\resumeSubheading{${company}}{Duration}{${title}}{Location}.`); return 0; }
    used.add(h);
    const text = h.args.join(" ");
    if (title && !partIs(h, title)) fatal.push(`${label}: the designation must be exactly "${title}".`);
    const want = [...yearsOf(r.startDate), ...(isCurrent(r) ? [] : yearsOf(r.endDate))];
    if (want.some((y) => !text.includes(y))) fatal.push(`${label}: the duration must be exactly as given (${[r.startDate, isCurrent(r) ? "Present" : r.endDate].filter(Boolean).join(" – ")}).`);
    if (isCurrent(r) && !/present|current/i.test(text)) fatal.push(`${label}: the duration must end in Present.`);
    const n = itemsAfter(h);
    const [lo, hi] = isCurrent(r) ? [5, 6] : [4, 5];
    if (n < lo || n > hi) problems.push(`${label} has ${n} bullets; the prompt asks for ${lo}–${hi} (${isCurrent(r) ? "current" : "previous"} company).`);
    return n;
  });

  for (const e of education) {
    for (const v of [e.institution, e.degree]) if (String(v || "").trim() && !has(s, v)) fatal.push(`The education section must keep "${String(v).trim()}" unchanged.`);
  }
  // Section 9: "Bold significant achievements and important metrics selectively", "Use subtle professional colors".
  const itemTexts = [];
  for (let k = s.indexOf("\\resumeItem"); k >= 0; k = s.indexOf("\\resumeItem", k + 1)) {
    const got = braceArgs(s, k + "\\resumeItem".length, 1);
    if (got) itemTexts.push(got.args[0]);
  }
  if (itemTexts.length && !itemTexts.some((t) => /\\textbf\b|\\bfseries\b/.test(t))) problems.push("No bullet has anything in bold: section 9 asks to bold significant achievements and important metrics selectively.");
  if (!/\\(textcolor|color|definecolor|colorbox)\b/.test(s.replace(/\\color\{black\}/g, ""))) problems.push("The document uses no colour: section 9 asks for subtle professional colors (\\definecolor in the body, then \\color or \\textcolor).");
  // The labeling of proposed claims is the report's list: an employer reads the resume.
  const label = plainOf(s.replace(/\\href\s*\{[^}]*\}/g, "")).match(/\b(proposed|to confirm|requires? confirmation|illustrative|unverified|to be verified)\b/);
  if (label) problems.push(`The resume says "${label[1]}": it is sent to the employer as written, so it must carry no such labels; list those lines in illustrativeClaims instead.`);
  if (contact.name && !has(s, contact.name)) fatal.push(`The header must show the name "${contact.name}".`);
  if (contact.email && !s.toLowerCase().includes(String(contact.email).toLowerCase())) fatal.push(`The header must show the email ${contact.email}.`);
  const digits = String(contact.phone || "").replace(/\D/g, "");
  if (digits.length >= 7 && !s.replace(/\D/g, "").includes(digits)) fatal.push(`The header must show the phone ${contact.phone}.`);
  for (const k of ["github", "linkedin"]) {
    const v = String(contact[k] || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "").toLowerCase();
    if (v && !s.toLowerCase().includes(v)) problems.push(`The header must link ${contact[k]}.`);
  }
  return { problems, fatal, bullets };
}

/** Pages of a compiled PDF (Tectonic writes the page tree in a compressed object stream). */
function pdfPageCount(buf) {
  const s = buf.toString("latin1");
  const parts = [s];
  const re = /(?<!end)stream\r?\n/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length, end = s.indexOf("endstream", start);
    if (end < 0) break;
    try { parts.push(zlib.inflateSync(buf.subarray(start, end)).toString("latin1")); } catch { /* not a deflate stream */ }
    re.lastIndex = end + 9;
  }
  const text = parts.join("\n");
  const counts = [...text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)].map((x) => Number(x[1] || x[2]));
  return counts.length ? Math.max(...counts) : (text.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
}

module.exports = { splitTexAnswer, checkResumeBody, pdfPageCount, plainOf, braceArgs };
