/**
 * functions/lib/resumeContent.cjs
 *
 * A tailored resume's content as the resume prompt returns it (version 6, Dec 31 2026), held to the prompt and the
 * owner's words before the template typesets it. The owner, on the first resume of the LaTeX version (Ocrolus, two
 * bullets a company, no summary, skills or projects): "why there are only two points and where are the projects and
 * why you are not using previous format and where are bold keywords". So:
 *   - 5–6 bullets for the current company and 4–5 for each previous one (the prompt's section 4);
 *   - the important technologies, keywords and metrics of each bullet marked **bold** (section 9, the old format);
 *   - a summary and skill categories (sections 5 and 7);
 *   - every project of the Profile kept (the old format), rewritten.
 * checkDraft lists what the answer gets wrong (sent back once for a correction); finishRoles and finishProjects make
 * the counts and the projects hold whatever the answer did, from the user's own points.
 */

const words = (s) => String(s || "").replace(/\*\*/g, "").toLowerCase().replace(/[^a-z0-9+#%$.]+/g, " ").trim().split(/\s+/).filter((w) => w.length > 2);
/** How much of `a`'s wording is in `b` (0..1): a rewritten bullet of a point shares most of its words. */
function overlap(a, b) {
  const wa = new Set(words(a)), wb = new Set(words(b));
  if (!wa.size) return 0;
  let n = 0;
  for (const w of wa) if (wb.has(w)) n++;
  return n / wa.size;
}
const bulletRange = (current) => (current ? [5, 6] : [4, 5]);
const textList = (list) => (Array.isArray(list) ? list : []).map((b) => String(typeof b === "string" ? b : b?.text || "").trim()).filter(Boolean);
const sameName = (a, b) => words(a).join(" ") === words(b).join(" ");

/** The answer's bullets for role i (by "number", 1-based as the prompt numbers them, or by "index"). */
function draftBullets(draft, i) {
  const list = Array.isArray(draft?.roles) ? draft.roles : [];
  const hit = list.find((r) => Number(r?.number) === i + 1) || list.find((r) => r?.number == null && Number(r?.index) === i);
  return textList(hit?.bullets);
}

/**
 * What the answer gets wrong. roles: the Profile's; projects: the Profile's ({ name }); isCurrent(role).
 * Missing content takes precedence over match. Counts and emphasis can be corrected independently.
 */
function inspectDraft(draft, { roles = [], projects = [], isCurrent = () => false } = {}) {
  const problems = [];
  const formatting = [];
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
    return { problems: ["The answer is not one JSON object of the shape section 11 gives."], penalty: 1000 };
  }
  if (!String(draft.summary || "").trim()) problems.push("\"summary\" is empty: section 5 asks for a 2–3 line professional summary.");
  const groups = Array.isArray(draft.skillGroups) ? draft.skillGroups.filter((g) => textList(g?.skills).length) : [];
  if (!groups.length) problems.push("\"skillGroups\" is empty: section 7 asks for a technical skills section in categories.");
  roles.forEach((r, i) => {
    const b = draftBullets(draft, i);
    const [lo, hi] = bulletRange(isCurrent(r));
    const label = `PROFESSIONAL EXPERIENCE ${i + 1} (${[r.title, r.company].filter(Boolean).join(" at ")})`;
    if (b.length < lo || b.length > hi) {
      const issues = b.length ? formatting : problems;
      issues.push(`${label} has ${b.length} bullets; it needs ${lo}–${hi} (${isCurrent(r) ? "current" : "previous"} company, section 4).`);
    }
    const plain = b.filter((t) => !/\*\*[^*]+\*\*/.test(t)).length;
    if (plain) formatting.push(`${label}: ${plain} bullet${plain > 1 ? "s have" : " has"} no **bold** keywords or metrics; mark the 2–4 most important in every bullet.`);
  });
  const got = Array.isArray(draft.projects) ? draft.projects : [];
  for (const p of projects) {
    if (p?.name && !got.some((g) => sameName(g?.name, p.name) && textList(g?.bullets).length)) problems.push(`The project "${p.name}" from MY CURRENT RESUME is missing: keep every one of my projects, rewritten for this job.`);
  }
  const label = JSON.stringify([draft.summary, draft.roles, draft.projects]).match(/\b(proposed|to confirm|requires? confirmation|illustrative|unverified|to be verified)\b/i);
  if (label) problems.push(`The resume says "${label[1]}": it is sent to the employer as written, so it carries no such labels; list those lines in "illustrativeClaims" instead.`);
  return { problems: problems.concat(formatting), penalty: scoreOf(draft, problems) };
}

function checkDraft(draft, rules) {
  return inspectDraft(draft, rules).problems;
}

/** Fewer problems is better; an answer that is not JSON is worst. */
const scoreOf = (draft, problems) => (draft && typeof draft === "object" ? 0 : 1000) + problems.length;

const MATCH_TARGET = 90;
const MAX_ATTEMPTS = 2;

function matchPercent(value) {
  if (typeof value === "string" && /^\d+(?:\.\d+)?%?$/.test(value.trim())) {
    value = Number(value.trim().replace(/%$/, ""));
  }
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

function preferDraft(candidate, current) {
  if (!current) return true;
  if (candidate.penalty !== current.penalty) return candidate.penalty < current.penalty;
  if (candidate.match !== current.match) return (candidate.match ?? -1) > (current.match ?? -1);
  return candidate.problems.length < current.problems.length;
}

function revisionPrompt({ draft, problems, match }) {
  const feedback = [...problems];
  if (match === null || match < MATCH_TARGET) {
    const score = match === null ? "missing or invalid" : `${match}%`;
    feedback.push(`The draft's ATS match is ${score}. Aim for at least ${MATCH_TARGET}% by improving the resume text.`);
    const requirements = Array.isArray(draft?.requirements) ? draft.requirements : [];
    for (const item of requirements) {
      if (item?.requirement && item.covered !== "yes") {
        feedback.push(`${item.need || "Requirement"} (${item.covered || "missing"}): ${item.requirement}`);
      }
    }
    feedback.push(...textList(draft?.gaps));
  }
  return [
    "Revise this draft once. Address the following issues together:",
    ...feedback.map((line) => `- ${line}`),
    "Start with missing mandatory qualifications. For each gap, identify the most relevant role or project. Replace weaker bullets with concrete examples of the relevant implementation, scope and outcome. Track any new illustrative metrics and technologies per section 3.",
    "Preserve strong evidence. Check each required bullet count and bold formatting before returning the result.",
    "Keep the same JD requirements and priorities. Recheck each against the revised text, quote the new evidence, list any remaining gaps and recalculate atsMatchPercent. Never raise the score just to reach the target.",
    "Return the complete section 11 JSON object.",
  ].join("\n");
}

/** Formatting and job alignment share a single revision. Keep the best complete draft and its own report. */
async function generateDraft({ ask, messages, rules, onRevisionError }) {
  const scores = [];
  let best;
  let firstProblems;
  let prompt = messages;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let response;
    try {
      response = await ask(prompt);
    } catch (err) {
      if (!best) throw err;
      scores.push(null);
      onRevisionError?.(err);
      break;
    }
    const { raw, draft } = response;
    const { problems, penalty } = inspectDraft(draft, rules);
    const match = matchPercent(draft?.atsMatchPercent);
    scores.push(match);
    if (attempt === 1) firstProblems = problems;
    const candidate = { draft, match, penalty, problems, attempt };
    if (preferDraft(candidate, best)) best = candidate;
    if (attempt === MAX_ATTEMPTS || (!problems.length && match >= MATCH_TARGET)) break;
    prompt = [
      ...messages,
      { role: "assistant", content: raw },
      { role: "user", content: revisionPrompt({ draft, match, problems }) },
    ];
  }
  return { ...best, scores, firstProblems };
}

/**
 * Each role's bullets as sent: the answer's, then the user's own points it did not already cover up to the minimum,
 * at most the maximum. ownPoints[i]: role i's points from the Profile.
 * @returns {{ bullets: string[][], toppedUp: number }}
 */
function finishRoles(draft, { roles = [], ownPoints = [], isCurrent = () => false } = {}) {
  let toppedUp = 0;
  const bullets = roles.map((r, i) => {
    const [lo, hi] = bulletRange(isCurrent(r));
    const out = draftBullets(draft, i).slice(0, hi);
    for (const p of ownPoints[i] || []) {
      if (out.length >= lo) break;
      if (out.some((b) => overlap(p, b) >= 0.5)) continue; // already said, rewritten
      out.push(p);
      toppedUp++;
    }
    return out;
  });
  return { bullets, toppedUp };
}

/**
 * The projects as sent: the answer's (a link kept from the Profile's project of the same name), then any Profile
 * project the answer left out, with its own points.
 */
function finishProjects(draft, { projects = [], ownPoints = [] } = {}) {
  const got = (Array.isArray(draft?.projects) ? draft.projects : [])
    .map((p) => ({ name: String(p?.name || "").trim(), technologies: String(p?.technologies || "").trim(), bullets: textList(p?.bullets) }))
    .filter((p) => p.name && p.bullets.length);
  const out = got.map((p) => {
    const own = projects.find((x) => sameName(x?.name, p.name));
    return { ...p, link: own?.link || "", technologies: p.technologies || own?.techStack || (own?.technologies || []).join(", ") };
  });
  projects.forEach((p, i) => {
    if (!p?.name || out.some((x) => sameName(x.name, p.name))) return;
    out.push({ name: p.name, link: p.link || "", technologies: p.techStack || (p.technologies || []).join(", "), bullets: ownPoints[i] || [] });
  });
  return out.filter((p) => p.bullets.length);
}

module.exports = { checkDraft, finishRoles, finishProjects, draftBullets, scoreOf, overlap, bulletRange, generateDraft, MATCH_TARGET };
