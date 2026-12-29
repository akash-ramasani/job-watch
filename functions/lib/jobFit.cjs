/**
 * functions/lib/jobFit.cjs
 *
 * How well a candidate's profile covers a job, as a number that can be
 * explained line by line. Replaces the old single-shot "relevance score",
 * which asked the model for a vibe and got bimodal answers (85+ or <30,
 * nothing in between) that often disagreed with the requirement-by-
 * requirement match report.
 *
 *   1. The model lists the job's key requirements (must / nice), and for
 *      each says whether the profile covers it — quoting the profile.
 *   2. Quotes are checked against the profile here; a claim whose quote
 *      isn't in the profile drops a level (yes → partial → no).
 *   3. The score is arithmetic: must-haves weigh 2, nice-to-haves 1;
 *      yes = 1, partial = ½.
 *   4. Role and seniority caps: a sales job can't score 40 because the
 *      candidate "communicates well", an internship can't top the list.
 *
 * The same assessment backs the job card's number and the Resume popup's
 * match report, so they always agree.
 */

const FIT_VERSION = 2;

const STOP = new Set([
  "with", "that", "this", "from", "into", "across", "using", "through", "their", "while", "where", "which", "about",
  "after", "before", "under", "over", "between", "within", "without", "including", "experience", "experienced",
  "years", "year", "team", "teams", "work", "worked", "working", "have", "has", "had", "been", "were", "also",
  "strong", "skilled", "skills", "ability", "abilities", "knowledge", "understanding", "familiar", "familiarity",
  "proficient", "proficiency", "candidate", "role", "roles", "such", "other", "more", "most", "very", "well",
  "built", "build", "building", "develop", "developed", "developing", "design", "designed", "designing",
  "system", "systems", "service", "services", "production", "platform", "platforms", "solutions", "solution",
]);

const norm = (s) => String(s || "").toLowerCase().replace(/\*\*/g, "").replace(/[^a-z0-9+#.]+/g, " ").replace(/\s+/g, " ").trim();
const contentWords = (s) => norm(s).split(" ").map((w) => w.replace(/^\.+|\.+$/g, "")).filter((w) => (w.length >= 3 || /[+#]/.test(w)) && !STOP.has(w));

/** Everything the candidate has written about themselves, for the prompt. */
function buildProfileText(profile, maxChars = 7000) {
  const p = profile || {};
  const plain = (s) => String(s || "").replace(/\*\*/g, "");
  const groups = Array.isArray(p.skillGroups) && p.skillGroups.length
    ? p.skillGroups
    : (p.skills?.length ? [{ label: "Skills", skills: p.skills }] : []);
  const parts = [];
  if (p.summary) parts.push(`SUMMARY\n${plain(p.summary)}`);
  if (groups.length) parts.push(`SKILLS\n${groups.map((g) => `${g.label}: ${(g.skills || []).join(", ")}`).join("\n")}`);
  if (p.roles?.length) {
    parts.push(`EXPERIENCE\n${p.roles.map((r) => {
      const head = `${r.title || ""} at ${r.company || ""} (${[r.startDate, r.endDate].filter(Boolean).join(" - ")})`;
      const bullets = plain(r.description).split("\n").map((b) => b.trim()).filter(Boolean).map((b) => `- ${b}`).join("\n");
      return `${head}\n${bullets}`;
    }).join("\n\n")}`);
  }
  if (p.projects?.length) {
    parts.push(`PROJECTS\n${p.projects.map((x) => `${x.name || ""}${x.techStack ? ` (${x.techStack})` : ""}\n${plain(x.description).split("\n").filter(Boolean).map((b) => `- ${b.trim()}`).join("\n")}`).join("\n\n")}`);
  }
  if (p.education?.length) parts.push(`EDUCATION\n${p.education.map((e) => `${e.degree || ""}, ${e.institution || ""}`).join("\n")}`);
  if (p.certifications?.length) parts.push(`CERTIFICATIONS\n${p.certifications.join("\n")}`);
  if (p.extraExperience) parts.push(`ALSO DONE (not on resume)\n${plain(p.extraExperience)}`);
  let text = parts.join("\n\n");
  if (text.length < 200 && p.rawText) text = `${text}\n\n${p.rawText}`;
  return text.slice(0, maxChars);
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
function parseMonth(s, now = new Date()) {
  const t = String(s || "").trim().toLowerCase();
  if (!t) return null;
  if (/present|current|now|today/.test(t)) return now.getFullYear() * 12 + now.getMonth();
  const y = t.match(/(19|20)\d{2}/);
  if (!y) return null;
  const m = t.match(/[a-z]{3,4}/);
  const month = m && MONTHS[m[0]] != null ? MONTHS[m[0]] : 0;
  return Number(y[0]) * 12 + month;
}

/** Years of professional experience from the profile's role dates (overlaps merged). */
function candidateYearsOf(profile, now = new Date()) {
  const spans = (profile?.roles || [])
    .map((r) => [parseMonth(r.startDate, now), parseMonth(r.endDate || "present", now)])
    .filter(([a, b]) => a != null && b != null && b >= a)
    .sort((x, y) => x[0] - y[0]);
  let months = 0;
  let cur = null;
  for (const [a, b] of spans) {
    if (!cur || a > cur[1]) { if (cur) months += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b);
  }
  if (cur) months += cur[1] - cur[0];
  return Math.round((months / 12) * 10) / 10;
}

// Titles decide the clear cases; the model only supplies the job's minimum years.
// Internships and co-ops are screened for anyone with experience. New-grad,
// rotational and early-career programs are kept (the user's choice): they are
// scored like any other job.
const ENTRY_TITLE_RE = /\b(intern|interns|internship|co-?op|apprentice|apprenticeship|(?:summer|fall|spring|winter) 20\d\d intern\w*)\b/i;
// Titles that are above the candidate whatever the posting says about years.
// Management titles are above an individual contributor with under 8 years too.
const ABOVE_TITLE_RE = /\b(principal|distinguished|fellow|director|vp|vice president|head of|chief|cto|(?<!lead )(?:senior|sr\.?|engineering|software|solutions|platform|infrastructure|data|security|development) manager|(?<!lead )manager,? (?:software|engineering|solutions|platform|infrastructure|data|security|development|site reliability|devops|machine learning|ml|ai))\b/i;
// "Staff" is used loosely (a 7-year "Staff Engineer" at a startup is common),
// so a staff title is above the candidate only when the posting states no
// reachable number of years.
const STAFF_TITLE_RE = /\b(?:sr\.?|senior )?staff\b/i;
// "Member of Technical Staff" (also "Member of Data Staff", "Member of
// Staff") is the plain engineer title at AI labs and research companies, not
// a staff-level rank; it must not read as "staff".
const MTS_RE = /\b(?:(?:sr\.?|senior|principal|distinguished|lead) )?member of (?:\w+ )?staff\b/gi;
const SOFTWARE_TITLE_RE = /\b(software (engineer|developer|development engineer)|sde|swe|back-?end (engineer|developer)|full[- ]?stack|forward[- ]deployed|platform engineer|web developer|front-?end (engineer|developer)|mobile (engineer|developer)|ios (engineer|developer)|android (engineer|developer))\b/i;
const ADJACENT_TITLE_RE = /\b(data engineer|devops|site reliability|sre|(ml|machine learning|ai) engineer|solutions? architect|cloud engineer|infrastructure engineer|security engineer|qa automation|test automation|sdet|data scientist|analytics engineer)\b/i;

// A business / data analyst's history, and job titles that are at least a
// related field for one (the model sometimes calls these "different").
const ANALYST_ROLE_RE = /\b(?:business|data|bi|reporting|analytics|insights|product|operations|decision support) analyst\b|\banalytics\b|\bbusiness intelligence\b/i;
const ANALYST_ADJACENT_TITLE_RE = /\b(?:data|business|bi|reporting|analytics|insights|product|marketing|decision support|operations) (?:analyst|analytics)\b|\bbusiness intelligence\b|\bdata scien(?:ce|tist)\b|\bdata engineer|\banalytics (?:engineer|consultant|manager|lead|advisor|specialist)\b|\bdecision scien(?:ce|tist)\b/i;

/** Is the candidate a business or data analyst (and not a software engineer)? */
function isAnalystCandidate(titles, softwareCandidate) {
  return !softwareCandidate && ANALYST_ROLE_RE.test((titles || []).join(" | "));
}

/** Does the candidate's own history read as software engineering? */
function isSoftwareCandidate(profile) {
  const titles = (profile?.roles || []).map((r) => r.title || "").join(" | ");
  return SOFTWARE_TITLE_RE.test(titles) || ADJACENT_TITLE_RE.test(titles);
}

/** Change stamp for a profile: assessments made against an older profile are stale. */
function profileStampOf(profile) {
  const t = profile?.updatedAt;
  if (t && typeof t.toMillis === "function") return t.toMillis();
  if (t && typeof t._seconds === "number") return t._seconds * 1000;
  return 0;
}

/**
 * Is a quoted piece of evidence really in the profile? Allows paraphrase at
 * the edges: at least 60% of its content words (and at least 2, or the
 * single word for a one-word quote) must appear in the profile.
 */
function evidenceSupported(evidence, profileWords) {
  const words = contentWords(evidence);
  if (words.length === 0) return false;
  const hits = words.filter((w) => profileWords.has(w)).length;
  if (words.length === 1) return hits === 1;
  return hits >= 2 && hits / words.length >= 0.6;
}

// Personality and vague qualities aren't checkable against a resume; the prompt
// says to skip them, but the model doesn't always, so they're dropped here.
const SOFT_REQ_RE = /\b(ambiguit|exceptional|first[- ]principles|passion|curio|communicat|collaborat|team player|teamwork|self[- ]starter|ownership|owner mindset|talk to users|fast[- ]paced|growth mindset|attention to detail|detail[- ]oriented|problem[- ]solv|work ethic|motivat|thrive|hungry|humble|interpersonal|proactive|adaptab|flexib|energetic|enthusias|evidence of|sense of urgency|bias (for|to) action|customer[- ]obsess|entrepreneurial|scrappy|comfortable with)/i;

const COVER_VALUE = { yes: 1, partial: 0.5, no: 0 };
// A job asking for at most this many years over the person's is a stretch:
// shown and scored, its score capped at STRETCH_CAP.
const STRETCH_YEARS = 4;
const STRETCH_CAP = 55;

// Named tools, with the other names a posting may use. 2026-12-09 audit of 4,107 scored jobs: in 256 the model listed a
// tool from the person's resume as a job requirement ("Stripe billing", "Terraform", "Next.js / React frontend") that
// the posting never names, and marked it covered, which raised the score. A requirement naming only tools the
// posting does not name is dropped here.
const TOOL_NAMES = [
  ["stripe"], ["terraform"], ["kubernetes", "k8s"], ["docker"], ["aws", "amazon web services"], ["gcp", "google cloud"], ["azure"],
  ["llm", "llms", "large language model", "language models"], ["rag", "retrieval"], ["next.js", "nextjs"], ["react", "react.js", "reactjs"],
  ["typescript"], ["javascript"], ["node.js", "nodejs", "node"], ["python"], ["java"], ["golang", "go"], ["rust"], ["c++", "cpp"], ["scala"],
  ["kotlin"], ["swift"], ["ruby", "rails"], ["php"], ["tensorflow"], ["pytorch", "torch"], ["kafka"], ["spark", "pyspark"], ["airflow"],
  ["temporal"], ["graphql"], ["grpc"], ["redis"], ["postgres", "postgresql"], ["mysql"], ["mongodb", "mongo"], ["snowflake"], ["dbt"],
  ["bigquery"], ["databricks"], ["elasticsearch", "elastic"], ["mcp", "model context protocol"], ["langchain"], ["vercel"], ["firebase"],
  ["salesforce"], ["sap"], ["tableau"], ["looker"], ["power bi", "powerbi"], ["ansible"], ["jenkins"], ["github actions"], ["datadog"],
  ["prometheus"], ["grafana"], ["opentelemetry"], ["istio"], ["helm"], ["argo", "argocd"], ["ray"], ["cuda"], ["triton"], ["vllm"],
];
const toolRe = (name) => new RegExp(`(?:^|[^a-z0-9+#.])${name.replace(/[.+#]/g, (c) => "\\" + c)}(?=$|[^a-z0-9+#])`, "i");
const TOOL_RES = TOOL_NAMES.map((names) => names.map(toolRe));
/**
 * Does the requirement name tools, none of which the posting names, with its other words mostly not in the posting
 * either? ("Stripe billing / payments" for an investing app: dropped; "Building LLM and AI agent applications" for a
 * posting about agents that never writes "LLM": kept.)
 */
function toolsNotInJob(requirement, jobText) {
  const named = TOOL_RES.filter((res) => res.some((re) => re.test(requirement)));
  if (!named.length || named.some((res) => res.some((re) => re.test(jobText)))) return false;
  let rest = String(requirement);
  for (const res of named) for (const re of res) rest = rest.replace(new RegExp(re.source, "gi"), " ");
  const words = contentWords(rest);
  if (!words.length) return true;
  const job = new Set(contentWords(jobText));
  return words.filter((w) => job.has(w)).length / words.length < 0.5;
}

/** Pure: turn the model's raw answer into a checked, scored assessment. */
function scoreAssessment(raw, profileText, { jobTitle = "", candidateYears = null, softwareCandidate = true, analystCandidate = false, jobText = "" } = {}) {
  const profileWords = new Set(contentWords(profileText));
  const reqs = (Array.isArray(raw?.requirements) ? raw.requirements : [])
    .map((q) => ({
      requirement: String(q.requirement || q.r || "").trim(),
      need: /nice|prefer|bonus|plus/i.test(String(q.need || q.n || "")) ? "nice" : "must",
      covered: ["yes", "partial", "no"].includes(String(q.covered || q.c || "").toLowerCase()) ? String(q.covered || q.c).toLowerCase() : "no",
      evidence: String(q.evidence || q.e || "").trim(),
    }))
    .filter((q) => q.requirement && !SOFT_REQ_RE.test(q.requirement))
    .filter((q) => !jobText || !toolsNotInJob(q.requirement, `${jobTitle} ${jobText}`))
    .slice(0, 14);

  let downgraded = 0;
  for (const q of reqs) {
    if (q.covered === "no") { q.evidence = ""; continue; }
    if (!evidenceSupported(q.evidence, profileWords)) {
      q.covered = q.covered === "yes" ? "partial" : "no";
      if (q.covered === "no") q.evidence = "";
      downgraded++;
    }
  }

  const weight = (q) => (q.need === "must" ? 2 : 1);
  const total = reqs.reduce((a, q) => a + weight(q), 0);
  const got = reqs.reduce((a, q) => a + weight(q) * COVER_VALUE[q.covered], 0);
  const coverage = total ? Math.round((got / total) * 100) : 0;

  // Role: the model judges the kind of work. For a software engineer, titles
  // overrule it: a software job in another domain (BCI, pathology, ads) is
  // not a different field. Other candidates get the model's judgement.
  let roleFit = ["same", "adjacent", "different"].includes(raw?.roleFit) ? raw.roleFit : "same";
  if (softwareCandidate) {
    if (SOFTWARE_TITLE_RE.test(jobTitle)) roleFit = "same";
    else if (roleFit === "different" && ADJACENT_TITLE_RE.test(jobTitle)) roleFit = "adjacent";
  } else if (analystCandidate && roleFit === "different" && ANALYST_ADJACENT_TITLE_RE.test(jobTitle)) {
    // Data science / data engineering / analytics titles are at least related for an analyst.
    roleFit = "adjacent";
  }

  // Level: decided here, not by the model — titles for the clear cases,
  // the job's minimum years against the candidate's for the rest.
  const minYears = Number.isFinite(Number(raw?.minYears)) && raw?.minYears !== null && raw?.minYears !== "" ? Number(raw.minYears) : null;
  // Entry-level titles are only "too junior" for someone with 2+ years, and
  // principal/director titles only "too senior" for someone with under 8.
  let level = "fits";
  const titleForLevel = String(jobTitle || "").replace(MTS_RE, (m) => (/principal|distinguished/i.test(m) ? "principal" : "engineer"));
  // Up to STRETCH_YEARS above the person's years is a stretch, not a screen:
  // many "8+ years" senior roles hire at 5-6 (2026-11-11). Further out still
  // screens; a staff title needs a stated number within 2 years, as before.
  const yearsOut = minYears != null && candidateYears != null && minYears > candidateYears + STRETCH_YEARS;
  const stretch = minYears != null && candidateYears != null && minYears > candidateYears + 2 && !yearsOut;
  const yearsStatedWithinReach = minYears != null && candidateYears != null && minYears <= candidateYears + 2;
  if (ENTRY_TITLE_RE.test(jobTitle)) { if (candidateYears != null && candidateYears >= 2) level = "entry"; }
  else if (ABOVE_TITLE_RE.test(titleForLevel) && (candidateYears == null || candidateYears < 8)) level = "above";
  else if (STAFF_TITLE_RE.test(titleForLevel) && (candidateYears == null || candidateYears < 8) && !yearsStatedWithinReach) level = "above";
  else if (yearsOut) level = "above";

  let score = coverage;
  let capNote = null;
  if (roleFit === "different" && score > 15) { score = 15; capNote = raw?.roleNote || "Different kind of role from yours"; }
  else if (roleFit === "adjacent" && score > 60) { score = 60; capNote = raw?.roleNote || "Related role, not quite yours"; }
  // Wrong level is not a cap but a screen: an internship or new-grad program
  // for someone with years of experience, or a job asking for 15 years or a
  // principal/director title, is not one the candidate qualifies for, so it
  // scores 0, is hidden from the list and never costs a model call.
  let screened = false;
  const isStretch = stretch && level === "fits";
  if (isStretch && score > STRETCH_CAP) { score = STRETCH_CAP; }
  if (isStretch) capNote = `Stretch: asks for ${minYears}+ years; your resume shows about ${Math.floor(candidateYears)}`;
  if (level === "entry") { score = 0; screened = true; capNote = "Internship or co-op"; }
  if (level === "above") {
    score = 0;
    screened = true;
    capNote = minYears != null && candidateYears != null && minYears > candidateYears + 2
      ? `Asks for ${minYears}+ years; your resume shows about ${Math.floor(candidateYears)}`
      : "More senior than your experience";
  }
  const seniorityFit = level === "entry" ? "too_junior" : level === "above" ? "too_senior" : "ok";

  return {
    version: FIT_VERSION,
    ...(screened ? { screened: true, families: [], why: "seniority" } : {}),
    ...(isStretch ? { stretch: true } : {}),
    score,
    coverage,
    roleFit,
    seniorityFit,
    minYears,
    candidateYears,
    capNote,
    requirements: reqs,
    downgraded,
    reason: screened ? capNote : isStretch ? `${capNote} · ${reasonFor({ score, requirements: reqs, capNote: null })}` : reasonFor({ score, requirements: reqs, capNote }),
  };
}

/** One line for the job card: what's covered and what isn't. */
function reasonFor({ requirements, capNote }) {
  const reqs = requirements || [];
  const must = reqs.filter((q) => q.need === "must");
  const base = must.length ? must : reqs;
  const yes = base.filter((q) => q.covered === "yes").length;
  const partly = base.filter((q) => q.covered === "partial").length;
  const missing = base.filter((q) => q.covered === "no").map((q) => shortReq(q.requirement));
  const head = `Covers ${yes} of ${base.length} ${must.length ? "must-haves" : "requirements"}${partly ? `, ${partly} partly` : ""}`;
  const tail = missing.length ? ` · missing ${missing.slice(0, 2).join(", ")}${missing.length > 2 ? ` +${missing.length - 2}` : ""}` : "";
  return capNote ? `${capNote} · ${head.toLowerCase()}` : `${head}${tail}`;
}
const QUALIFIER_RE = /^(?:proven|demonstrated|hands-on|strong|solid|deep|extensive|practical|working|professional|excellent|good|advanced|expert|prior|significant|some)\s+/i;
const LEAD_RE = /^(?:experience|expertise|knowledge|familiarity|proficiency|understanding|background|track record)(?:\s+(?:with|in|of|using|on))?\s+/i;
function shortReq(s) {
  let t = String(s || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim();
  // "Hands-on experience with Kubernetes" → "Kubernetes"; years stay ("5+ years backend").
  for (let prev = ""; prev !== t; ) { prev = t; t = t.replace(QUALIFIER_RE, "").replace(LEAD_RE, ""); }
  t = t.charAt(0).toUpperCase() + t.slice(1);
  if (t.length <= 38) return t;
  const cut = t.slice(0, 37);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : 37).replace(/[\s,;:/-]+$/, "")}…`;
}

// Bump when SYSTEM_PROMPT changes what an assessment means; stored fits carry
// it as fit.prompt (missing = 1), and older ones aren't reused for duplicates.
// 2: roleFit judged against the candidate's own recent titles (analysts too).
// 3: data science / engineering / analytics titles are never "different" for an analyst.
const PROMPT_VERSION = 3;

const SYSTEM_PROMPT = `You compare one job description with one candidate's profile. You are strict and literal.

1. List the job's 6-12 most important requirements, in the job's own words, shortest form (e.g. "Kubernetes", "5+ years backend development", "Go or Java", "Security+ certification"). Mark each "must" (required / minimum qualifications) or "nice" (preferred / bonus).
   Only concrete, checkable things: technologies, tools, languages, domains, years of experience, degrees, certifications, clearances, specific responsibilities. NEVER list personality traits or vague qualities (comfortable with ambiguity, exceptional ability, first-principles thinking, passion, curiosity, communication, teamwork, ownership mindset).
2. For each requirement decide if the PROFILE shows it:
   - "yes": the profile states it or a direct equivalent.
   - "partial": the profile shows part of it (fewer years, a closely related tool, used once in a project).
   - "no": the profile does not show it. Plausible or learnable is still "no".
   For "yes" and "partial", "e" MUST be a short exact quote copied from the PROFILE (5-15 words). Never quote the job description. If you can't quote the profile, answer "no".
   For a years requirement, compare with the candidate's total professional experience given at the top of the profile.
3. minYears: the minimum years of professional experience the job requires, as a number (null if not stated).
4. roleFit — the kind of WORK only, compared with the CANDIDATE'S RECENT TITLES, ignoring industry, domain, product area and platform:
   "same" = the same function as those titles, e.g.
     for a software engineer: any kind of software engineering, whatever the domain;
     for a business or data analyst: business analysis, data / BI / reporting analysis, analytics, and analyst or associate roles in strategy & operations, finance, product or marketing whose work is mainly data analysis, SQL, dashboards and requirements.
   "adjacent" = a related function the candidate could credibly move into, e.g.
     for a software engineer: data engineering, DevOps/SRE, ML, solutions architecture, QA automation;
     for a business or data analyst: data science, analytics engineering, data engineering, product or program management, business operations, strategy & operations roles that are mostly planning rather than analysis.
   "different" = another field, e.g. sales, account management, marketing execution, recruiting, HR, payroll or accounting, nursing, mechanical/electrical/manufacturing engineering; software engineering for an analyst; product or program management for a software engineer.
   roleNote: a few words naming the job's field when not "same", e.g. "Sales role", "Payroll role", "Engineering role".

Return ONLY JSON:
{"roleFit":"same|adjacent|different","roleNote":"...","minYears":null,"requirements":[{"r":"...","n":"must|nice","c":"yes|partial|no","e":"exact quote from profile or empty"}]}`;

/**
 * Ask the model and score its answer.
 * @param {{ client, model, profileText, jobTitle, jobDescription, timeoutMs? }} args
 */
/** True for an Anthropic SDK client (Messages API); false for an OpenAI one. */
const isClaudeClient = (client) => Boolean(client?.messages?.create) && !client?.chat;

// Effort for the Claude scorer. The task is rubric extraction against a short
// profile, so "low" (the cheapest level, thinking off) is enough; raise to
// "medium" if audits show missed requirements.
const CLAUDE_SCORER_EFFORT = process.env.CLAUDE_SCORER_EFFORT || "low";

/**
 * One model call: the system prompt, the candidate (titles + profile) and the
 * job. The candidate part is the same on every call for a user, so with Claude
 * it is marked as a prompt-cache prefix (system + profile ≈ 2.5k tokens, well
 * over the 512-token minimum); only the job text is billed at full price.
 */
// The job field is two thirds the size of a full posting, so a longer cut still sends less on average and cuts off fewer requirements.
const JD_CHARS = 8000;
async function requestAssessment({ client, model, system, candidate, job, maxTokens, timeoutMs }) {
  if (isClaudeClient(client)) {
    // Claude 5 models reject non-default temperature/top_p and assistant
    // prefill, so neither is sent; the prompt's "Return ONLY JSON" plus the
    // fence-stripping below is what keeps the output parseable.
    const res = await client.messages.create(
      {
        model,
        max_tokens: maxTokens,
        system: [{ type: "text", text: system }],
        messages: [{
          role: "user",
          content: [
            { type: "text", text: candidate, cache_control: { type: "ephemeral" } },
            { type: "text", text: job },
          ],
        }],
        thinking: { type: "disabled" },
        output_config: { effort: CLAUDE_SCORER_EFFORT },
      },
      { timeout: timeoutMs }
    );
    const text = (res?.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    return { text, usage: res?.usage || null, cut: res?.stop_reason === "max_tokens" };
  }
  const completion = await client.chat.completions.create(
    {
      model,
      temperature: 0,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: candidate + job },
      ],
    },
    { timeout: timeoutMs }
  );
  return { text: completion.choices?.[0]?.message?.content || "", usage: completion.usage || null, cut: completion.choices?.[0]?.finish_reason === "length" };
}

/** `jobJd` is the job field (lib/jdExtract.cjs aiJobText): the job without company text, so more of it fits. Without it the full description is read. */
const FIT_MAX_TOKENS = 900;
async function assessJobFit({ client, model, profileText, jobTitle, jobDescription, jobJd = null, candidateYears = null, softwareCandidate = true, candidateTitles = [], timeoutMs = 45000, log = console.warn }) {
  const titles = (candidateTitles || []).filter(Boolean).slice(0, 3).join("; ");
  const candidate = `${titles ? `## CANDIDATE'S RECENT TITLES: ${titles}\n\n` : ""}## PROFILE${candidateYears != null ? ` (total professional experience: about ${candidateYears} years)` : ""}\n${profileText}\n\n`;
  const job = `## JOB: ${jobTitle || ""}\n${jobJd ? String(jobJd).slice(0, JD_CHARS) : String(jobDescription || "").slice(0, 6000)}`;
  // An answer cut at the token limit cannot be parsed, and asked the same way it is cut again: the caller's
  // second try failed like the first and the job waited for the backlog, 10 minutes or more (a posting with eight
  // must-haves, 2026-12-28; 18 of 515 applications in two weeks were scored that late). So a cut answer is asked
  // once more with twice the room, here. An answer that still cannot be used says why in the log.
  const parse = (text) => {
    try { const raw = JSON.parse(String(text || "").replace(/^[\s\S]*?(?=\{)/, "").replace(/\}[^}]*$/, "}")); return Array.isArray(raw?.requirements) && raw.requirements.length ? raw : null; }
    catch { return null; }
  };
  let got = await requestAssessment({ client, model, system: SYSTEM_PROMPT, candidate, job, maxTokens: FIT_MAX_TOKENS, timeoutMs });
  let raw = parse(got.text);
  if (!raw && got.cut) {
    got = await requestAssessment({ client, model, system: SYSTEM_PROMPT, candidate, job, maxTokens: FIT_MAX_TOKENS * 2, timeoutMs });
    raw = parse(got.text);
  }
  if (!raw) {
    log(`assessJobFit: the answer for "${String(jobTitle || "").slice(0, 60)}" could not be used (${got.cut ? "cut at the token limit" : "not the JSON asked for"}, ${String(got.text || "").length} characters)`);
    return null;
  }
  const fit = scoreAssessment(raw, profileText, { jobTitle, candidateYears, softwareCandidate, analystCandidate: isAnalystCandidate(candidateTitles, softwareCandidate), jobText: `${jobJd || ""} ${jobDescription || ""}` });
  return fit && { ...fit, prompt: PROMPT_VERSION, model };
}
/** The candidate's most recent job titles, newest first (the AI judges roleFit against them). */
function recentTitlesOf(profile) {
  return (profile?.roles || []).map((r) => String(r.title || "").trim()).filter(Boolean).slice(0, 3);
}

/**
 * What gets stored for a job skipped by the job-type filter (jobFamilies.cjs):
 * not an assessment, just why it wasn't scored. The Resume popup still runs
 * a full assessment on it if asked.
 */
function screenedFit({ families = [], why = "type", note = "" } = {}) {
  const { familyLabel } = require("./jobFamilies.cjs");
  const reason = why === "eligibility" ? "Not eligible (visa, citizenship or clearance)" : why === "seniority" ? (note || "More senior than your experience") : why === "type" && families.length
    ? `Not one of your job types (${familyLabel(families[0])})`
    : "Doesn't look like your field";
  return {
    version: FIT_VERSION,
    screened: true,
    families,
    why,
    score: 0,
    coverage: null,
    roleFit: "different",
    seniorityFit: null,
    minYears: null,
    capNote: reason,
    requirements: [],
    downgraded: 0,
    reason,
  };
}

module.exports = {
  FIT_MAX_TOKENS,
  FIT_VERSION,
  PROMPT_VERSION,
  recentTitlesOf,
  isAnalystCandidate,
  assessJobFit,
  isClaudeClient,
  screenedFit,
  isSoftwareCandidate,
  scoreAssessment,
  buildProfileText,
  profileStampOf,
  candidateYearsOf,
  evidenceSupported,
  reasonFor,
  contentWords,
  toolsNotInJob,
};
