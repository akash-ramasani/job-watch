// revise.cjs — "Review first" (2026-12-12): the person's own instruction, applied to one answer of an application or
// to the job's tailored resume, before anything is filled.
//
// The extension shows the person every answer and the resume (extension/content/review.js). Beside each is a small
// box: "shorter, and mention the payments work", "drop the Kafka bullet". What they type comes here with the text
// as it stands, and the changed text goes back for them to read and approve.
//
//   reviseAnswer(q, ctx, deps)  -> { value } | { values }      (throws ReviseError with words for the person)
//   reviseResume(input, deps)   -> { resume, note, changed }
//
// The rules the answers and the resume were written under still hold:
//   - citizenship, visa, work authorization, export, clearance and the voluntary EEO questions are never answered by
//     the AI on its own (ai-text.cjs complianceQuestion, eeo.cjs). Here the person dictates the change and reads it
//     before approving, so it is made (2026-12-12: "the Profile's answers should be changeable by the AI too"), but
//     only from the instruction's own words: nothing about their status or identity is inferred;
//   - a choice stays one of the form's own options;
//   - no invented facts. The person is the authority on their own experience, so a fact they state in the
//     instruction may be used; nothing else is added beyond what the profile and the resume hold;
//   - on the resume, employers, titles, dates, schools and contact details are the Profile page's, not the AI's.
const { complianceQuestion, chatWithRetry, LEAK, META_REPLY, keepTokens } = require("./ai-text.cjs");
const { statusTextConflict } = require("./statusGuard.cjs");
const eeoLib = require("./eeo.cjs");

/** An error whose message is shown to the person as it is. */
class ReviseError extends Error {
  constructor(message) { super(message); this.name = "ReviseError"; this.forPerson = true; }
}

const CHOICE = new Set(["select", "multiselect", "boolean"]);
const INSTRUCTION_MAX = 600;
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const oneLine = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

let _style;
async function style() {
  if (!_style) _style = await import("./style.mjs");
  return _style;
}

function parseJson(raw) {
  const text = String(raw || "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(text); } catch { return JSON.parse(require("jsonrepair").jsonrepair(text)); }
}

/** What the person typed, checked: something to do, and short. */
function instructionOf(text) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (t.length < 2) throw new ReviseError("Say what to change.");
  if (t.length > INSTRUCTION_MAX) throw new ReviseError(`Keep the instruction under ${INSTRUCTION_MAX} characters.`);
  return t;
}

/**
 * A question about the person's own legal status or identity (work authorization, sponsorship, citizenship, clearance,
 * the voluntary self-identification questions): "status" | "identity" | "". The AI answers these nowhere on its own;
 * here it changes one only to what the person's instruction says.
 */
function ownQuestion(q, companyName) {
  const label = String(q?.label || "");
  if (q?.eeo || eeoLib.eeoKind(label)) return "identity";
  if (complianceQuestion({ label, description: q?.help || "" }, { prose: q?.kind === "longtext", companyName })) return "status";
  return "";
}
/** The instruction itself speaks of the person's status: what it says there is theirs to say. */
const STATUS_WORDS = /\b(sponsor\w*|visa|authori[sz]\w*|citizen\w*|clearance|green card|permanent resident|h-?1b|opt|ead|work permit)\b/i;

/** The candidate as the answer-writing prompts show them (ai-text.cjs answerFreeText). */
function candidateLines(ctx) {
  return [
    `Candidate: ${ctx.name || ""}${ctx.currentTitle ? `, ${ctx.currentTitle}` : ""}`,
    ctx.summary ? `Summary: ${ctx.summary}` : "",
    ctx.skills ? `Skills: ${ctx.skills}` : "",
    ctx.roles?.length ? `Experience:\n${ctx.roles.map((r) => `- ${r}`).join("\n")}` : "",
    ctx.projects?.length ? `Projects:\n${ctx.projects.map((r) => `- ${r}`).join("\n")}` : "",
    ctx.education?.length ? `Education: ${ctx.education.join("; ")}` : "",
    ctx.notes ? `In the candidate's own words:\n${ctx.notes}` : "",
    "",
    `Applying for: ${ctx.jobTitle || "the role"} at ${ctx.companyName || "the company"}`,
    ctx.jobDescription ? `Job description: ${String(ctx.jobDescription).slice(0, 3000)}` : "",
  ].filter((x) => x !== "");
}

/**
 * One answer, changed as the person asks.
 *   q   = { label, help?, kind, options? [label], current (string | [string]), instruction, eeo? }
 *   ctx = ai-text.cjs aiContext(profile, resume, job)
 *   deps = { openai, model }
 */
async function reviseAnswer(q, ctx, { openai, model }) {
  const instruction = instructionOf(q?.instruction);
  const label = oneLine(q?.label, 600);
  if (!label) throw new ReviseError("This box has no question to answer.");
  const own = ownQuestion(q, ctx?.companyName);
  if (!openai) throw new ReviseError("The AI is not available for this account. Change the answer by hand.");
  const kind = String(q.kind || "text");
  const help = oneLine(q.help, 800);

  if (CHOICE.has(kind)) {
    const options = (Array.isArray(q.options) ? q.options : []).map((o) => oneLine(o, 300)).filter(Boolean).slice(0, 400);
    if (!options.length) throw new ReviseError("This form's choices are not known here. Change it on the form after it is filled.");
    const multi = kind === "multiselect";
    const current = (Array.isArray(q.current) ? q.current : [q.current]).map((v) => oneLine(v, 300)).filter(Boolean);
    const sys = `You are the candidate filling out your own job application. One question offers a fixed list of options. You chose an answer; now you want it changed, as your instruction says. Pick ${multi ? "every option that is true" : "the one option"} that follows the instruction, copied exactly from the list. Never pick something that is not on the list. A fact stated in the instruction is true. If no option on the list fits the instruction, pick nothing and say why.${own ? " This question is about your own legal status or identity: pick only what the instruction itself says. If the instruction does not say which answer is true, pick nothing." : ""} Reply with JSON only: {"values": ["option text"], "why": "a few words"}.`;
    const user = [...candidateLines(ctx), "", `Question: ${label}`, help ? `Details: ${help}` : "", `Options:\n${options.map((o) => `- ${o}`).join("\n")}`, `Current answer: ${current.join("; ") || "(none)"}`, `Instruction: ${instruction}`].filter((x) => x !== "").join("\n");
    const res = await chatWithRetry(openai, { model, temperature: 0, max_tokens: 400, response_format: { type: "json_object" }, messages: [{ role: "system", content: sys }, { role: "user", content: user }] });
    let out = null;
    try { out = parseJson(res.choices?.[0]?.message?.content); } catch { out = null; }
    const byNorm = new Map(options.map((o) => [norm(o), o]));
    const picked = [...new Set((Array.isArray(out?.values) ? out.values : []).map((v) => byNorm.get(norm(v))).filter(Boolean))];
    if (!picked.length) throw new ReviseError(oneLine(out?.why, 200) ? `No option fits that: ${oneLine(out.why, 200)}` : "None of the form's options fits that. Pick one by hand.");
    return multi ? { values: picked } : { value: picked[0] };
  }

  if (!["text", "longtext", "number", "cover-text"].includes(kind)) throw new ReviseError("This box cannot be changed here. Change it on the form after it is filled.");
  const { STYLE_PROMPT, sanitizeText, sanitizeBlock } = await style();
  const long = kind === "longtext" || kind === "cover-text";
  const num = kind === "number";
  const current = String(Array.isArray(q.current) ? q.current.join(", ") : q.current ?? "").slice(0, 6000);
  const sys = `You are the candidate filling out your own job application. You are a human, never say you are an AI. ${STYLE_PROMPT} Below is one question and the answer you wrote. You now want it changed: follow your instruction exactly, and keep everything the instruction does not touch. A fact stated in the instruction is true and may be used. Beyond that, use only the experience shown: never invent an employer, a tool, a number, a date or an event. Answer in first person. ${num ? "Reply with a single number only, no words." : "Reply with the new answer only: no preamble, no quotation marks, no note about what you changed."} ${own ? " This question is about your own legal status or identity: say only what the instruction says about it, and nothing it does not say." : ""} If the instruction cannot be followed without inventing something, reply NEEDS_REVIEW.`;
  const user = [...candidateLines(ctx), "", `Question: ${label}`, help ? `Details: ${help}` : "", `Your current answer:\n${current || "(empty)"}`, "", `Instruction: ${instruction}`].filter((x) => x !== "").join("\n");
  const ask = async (extra, temperature) => {
    const res = await chatWithRetry(openai, { model, temperature, max_tokens: kind === "cover-text" ? 900 : long ? 600 : 200, messages: [{ role: "system", content: sys + (extra ? ` ${extra}` : "") }, { role: "user", content: user }] });
    return res.choices?.[0]?.message?.content?.trim() || "";
  };
  let raw = await ask("", 0.4);
  if (raw && (META_REPLY.test(raw) || LEAK.test(raw)) && !/NEEDS_REVIEW/i.test(raw)) raw = await ask("Your previous draft talked about the instruction or asked a question back. Never do that. Reply with the changed answer itself.", 0.3);
  if (!raw || /NEEDS_REVIEW/i.test(raw) || META_REPLY.test(raw) || LEAK.test(raw)) throw new ReviseError("The AI could not make that change without inventing something. Change the answer by hand, or say it another way.");
  // A rewrite that drifts into misstating the person's status is not passed on. What they said about their status
  // themselves, in the instruction or on a question that asks for it, is theirs to say.
  const wrong = ctx?.profile && !own && !STATUS_WORDS.test(instruction) ? statusTextConflict(ctx.profile, raw) : "";
  if (wrong) throw new ReviseError(`That rewrite would misstate your work authorization (${wrong}). Say it another way, or change the answer by hand.`);
  if (num) {
    const n = raw.match(/-?\d+(\.\d+)?/)?.[0];
    if (!n) throw new ReviseError("The AI did not give a number. Type it by hand.");
    return { value: n };
  }
  // Several paragraphs (a cover letter, a long answer) keep their breaks; a short answer is one line.
  const clean = /\n\s*\n/.test(raw) && long ? sanitizeBlock(raw) : keepTokens(sanitizeText, raw);
  if (!clean) throw new ReviseError("The AI's answer was empty. Change the answer by hand.");
  return { value: clean };
}

// ── The tailored resume ─────────────────────────────────────────────────────

const RESUME_LIMITS = { summary: 1400, bullet: 700, bullets: 16, groups: 14, skills: 60, skill: 80, certifications: 24 };
const text = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim().slice(0, n);
const bulletsOf = (list) => (Array.isArray(list) ? list : []).map((b) => text(typeof b === "string" ? b : b?.text, RESUME_LIMITS.bullet)).filter(Boolean).slice(0, RESUME_LIMITS.bullets);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The parts of a tailored resume an instruction may change, with what each role and project is (read-only). */
function editableResume(resume) {
  const groups = Array.isArray(resume.skillGroups) && resume.skillGroups.length ? resume.skillGroups : (Array.isArray(resume.skills) && resume.skills.length ? [{ label: "Skills", skills: resume.skills }] : []);
  return {
    summary: String(resume.summary || ""),
    skillGroups: groups.map((g) => ({ label: String(g?.label || "Skills"), skills: (g?.skills || []).map(String) })),
    roles: (resume.roles || []).map((r, index) => ({ index, title: r.title || "", company: r.company || "", dates: [r.startDate, r.endDate].filter(Boolean).join(" to "), bullets: bulletsOf(r.bullets) })),
    projects: (resume.projects || []).map((p, index) => ({ index, name: p.name || "", bullets: bulletsOf(p.bullets) })),
    certifications: (resume.certifications || []).map(String),
  };
}

/** What the person's own resume says, for the "no invented facts" rule. */
function profileFacts(profile) {
  const p = profile || {};
  return {
    summary: String(p.summary || "").slice(0, 1500),
    skills: Array.isArray(p.skillGroups) && p.skillGroups.length ? p.skillGroups.map((g) => ({ label: g?.label || "Skills", skills: g?.skills || [] })) : (p.skills || []),
    roles: (p.roles || []).slice(0, 12).map((r) => ({ title: r.title || "", company: r.company || "", dates: [r.startDate, r.endDate].filter(Boolean).join(" to "), description: String(r.description || "").slice(0, 2500) })),
    projects: (p.projects || []).slice(0, 10).map((x) => ({ name: x.name || "", technologies: x.techStack || (x.technologies || []).join(", "), description: String(x.description || "").slice(0, 1200) })),
    certifications: p.certifications || [],
    extraExperience: String(p.extraExperience || "").slice(0, 2000),
  };
}

const RESUME_SYSTEM = `You edit one candidate's resume, already tailored to one job, following the candidate's own instruction.

Rules. Breaking one makes the output unusable:
1. Do what the instruction says and nothing else. Every summary sentence, skill and bullet the instruction does not touch stays word for word as it is.
2. No invented facts. A tool, language, framework, number, responsibility, certification or result may appear only if it is in the current resume, in the candidate's profile, or stated by the candidate in the instruction (they are the authority on their own experience). Never add anything else to make the resume fit the job.
3. You do not write employers, job titles, dates, locations, schools, degrees or contact details. Refer to roles and projects by their "index". If the instruction asks to change one of those, change nothing and say in "cannot" that those come from the Profile page.
4. A role or project is removed only when the instruction clearly asks for that ("remove": true). Never remove the last role.
5. Keep the resume's style: plain, specific, first-person implied, no em dashes, no buzzword padding. Key terms stay wrapped in **double asterisks** as they are now; a bullet you write gets 2-4 such terms.
6. If the instruction is unclear, is not about this resume, or cannot be followed under these rules, change nothing and explain in "cannot" in one short sentence.

Reply with JSON only, holding ONLY the parts you changed (a part you leave out stays as it is):
{
  "summary": "the whole new summary",
  "skillGroups": [{ "label": "Languages", "skills": ["every", "skill", "of", "every", "group"] }],
  "roles": [{ "index": 0, "bullets": ["every bullet of this role, in order"] }, { "index": 2, "remove": true }],
  "projects": [{ "index": 0, "bullets": ["every bullet of this project"] }],
  "certifications": ["the whole list"],
  "note": "one short sentence, to the candidate, saying what you changed",
  "cannot": ""
}`;

/**
 * The tailored resume, changed as the person asks.
 *   input = { resume, profile, instruction, jobTitle?, companyName? };  deps = { client, model }
 * Returns { resume, note, changed: [part names] }. Throws ReviseError when nothing can be changed.
 */
async function reviseResume({ resume, profile, instruction: asked, jobTitle = "", companyName = "" }, { client, model }) {
  const instruction = instructionOf(asked);
  if (!resume || !Array.isArray(resume.roles) || !resume.roles.length) throw new ReviseError("There is no tailored resume for this job yet.");
  if (!client) throw new ReviseError("The AI is not available right now. Try again in a little while.");
  const now = editableResume(resume);
  const res = await client.chat.completions.create({
    model, temperature: 0.2, max_tokens: 8000, response_format: { type: "json_object" },
    messages: [
      { role: "system", content: RESUME_SYSTEM },
      { role: "user", content: [`## The job\n${oneLine(jobTitle, 300) || "the role"} at ${oneLine(companyName, 200) || "the company"}`, `## The candidate's profile (JSON): the facts that may be used\n${JSON.stringify(profileFacts(profile))}`, `## The resume as it is now (JSON)\n${JSON.stringify(now)}`, `## The candidate's instruction\n${instruction}`].join("\n\n") },
    ],
  }, { timeout: 90000 });
  let draft;
  try { draft = parseJson(res.choices?.[0]?.message?.content); } catch { throw new ReviseError("The AI's reply could not be read. Try again."); }
  if (!draft || typeof draft !== "object") throw new ReviseError("The AI's reply could not be read. Try again.");

  const next = { ...resume };
  const changed = [];
  if (typeof draft.summary === "string" && text(draft.summary, RESUME_LIMITS.summary) && text(draft.summary, RESUME_LIMITS.summary) !== text(now.summary, RESUME_LIMITS.summary)) { next.summary = text(draft.summary, RESUME_LIMITS.summary); changed.push("summary"); }
  if (Array.isArray(draft.skillGroups) && draft.skillGroups.length) {
    const groups = draft.skillGroups.slice(0, RESUME_LIMITS.groups)
      .map((g) => ({ label: text(g?.label, 60) || "Skills", skills: [...new Set((Array.isArray(g?.skills) ? g.skills : []).map((s) => text(s, RESUME_LIMITS.skill)).filter(Boolean))].slice(0, RESUME_LIMITS.skills) }))
      .filter((g) => g.skills.length);
    if (groups.length && !same(groups, now.skillGroups)) {
      next.skillGroups = groups;
      next.skills = groups.flatMap((g) => g.skills);
      changed.push("skills");
    }
  }
  const editList = (kind, have, drafts, keepOne) => {
    const byIndex = new Map((Array.isArray(drafts) ? drafts : []).filter((d) => d && Number.isInteger(Number(d.index))).map((d) => [Number(d.index), d]));
    let touched = false;
    let out = (have || []).map((item, index) => {
      const d = byIndex.get(index);
      if (!d) return item;
      if (d.remove === true) { touched = true; return null; }
      const bullets = bulletsOf(d.bullets);
      if (!bullets.length || same(bullets, bulletsOf(item.bullets))) return item;
      touched = true;
      return { ...item, bullets };
    });
    // The last role is never removed: the resume would have no experience.
    if (keepOne && !out.some(Boolean)) { out = have; touched = false; }
    if (touched) { next[kind] = out.filter(Boolean); changed.push(kind); }
  };
  editList("roles", resume.roles, draft.roles, true);
  editList("projects", resume.projects, draft.projects, false);
  if (Array.isArray(draft.certifications)) {
    const certs = draft.certifications.map((c) => text(c, 200)).filter(Boolean).slice(0, RESUME_LIMITS.certifications);
    if (!same(certs, now.certifications)) { next.certifications = certs; changed.push("certifications"); }
  }
  if (!changed.length) {
    const why = oneLine(draft.cannot, 240);
    throw new ReviseError(why || "Nothing was changed. Say which part to change, and how.");
  }
  return { resume: next, note: oneLine(draft.note, 240) || `Changed: ${changed.join(", ")}.`, changed };
}

module.exports = { ReviseError, reviseAnswer, reviseResume, ownQuestion, editableResume, INSTRUCTION_MAX };
