// style.mjs
//
// Enforces the applicant's writing style on EVERY generated word (tailored
// resume bullets, cover letter, free-text answers):
//   - the period is the only punctuation mark (no commas, dashes, semicolons,
//     colons, exclamation or question marks, parentheses, brackets, quotes,
//     ellipses, bullets)
//   - short sentences, one idea each, the words a ten year old knows
//   - plain, human wording, no polished "AI" phrasing
//   - small grammatical imperfections are fine (do not over-correct)
//
// The generation PROMPT (STYLE_PROMPT) asks the model to write this way. The
// SANITIZER is the deterministic backstop: whatever the model returns, we strip
// it down to the allowed punctuation so a stray colon or em dash can never slip
// into a submitted application. The READABILITY check tells the caller when an
// answer still reads too hard so it can ask for a simpler one.

// Phrases that read as machine-written, or words a ten year old would not use.
// Replaced with plainer wording.
const AI_TELLS = [
  [/\bI am (excited|thrilled|delighted|eager) to\b/gi, "I want to"],
  [/\b(leverage|utilize|utilise)\b/gi, "use"],
  [/\b(leveraged|utilized|utilised)\b/gi, "used"],
  [/\b(delve into|dive deep into)\b/gi, "look at"],
  [/\b(furthermore|moreover|additionally)\b/gi, "also"],
  [/\b(in conclusion|to conclude)\b/gi, "so"],
  [/\ba testament to\b/gi, "a sign of"],
  [/\bseamlessly\b/gi, "easily"],
  [/\brobust\b/gi, "strong"],
  [/\bspearheaded\b/gi, "led"],
  [/\bfacilitate\b/gi, "help"],
  [/\bfacilitated\b/gi, "helped"],
  [/\b(implement|implemented|implementing)\b/gi, (m) => ({ implement: "build", implemented: "built", implementing: "building" })[m.toLowerCase()]],
  [/\b(optimize|optimise)\b/gi, "improve"],
  [/\b(optimized|optimised)\b/gi, "improved"],
  [/\bcollaborate(d)?\b/gi, (m, d) => (d ? "worked" : "work") + " together"],
  [/\bcommunicate(d)?\b/gi, (m, d) => (d ? "talked" : "talk")],
  [/\bprioritize(d)?\b/gi, (m, d) => (d ? "put first" : "put first")],
  [/\bdemonstrate(d)?\b/gi, (m, d) => (d ? "showed" : "show")],
  [/\bsubsequently\b/gi, "then"],
  [/\bapproximately\b/gi, "about"],
  [/\bnumerous\b/gi, "many"],
  [/\bsufficient\b/gi, "enough"],
  [/\bobtain(ed)?\b/gi, (m, d) => (d ? "got" : "get")],
  [/\bcommence(d)?\b/gi, (m, d) => (d ? "started" : "start")],
  [/\bassist(ed)?\b/gi, (m, d) => (d ? "helped" : "help")],
  [/\bpassionate about\b/gi, "really into"],
  [/\bin order to\b/gi, "to"],
];

// Words whose symbols are part of the word go through the cleanup whole:
// links, email addresses and language names. Without this "C++ and C#"
// became "C and C", ".NET" became "NET" and a GitHub link "https. Or or
// github.com or ..." (2026-12-05). lib/apply/ai-text.cjs keepTokens did this
// around the cleanup for AI answers and cover letters only; here it covers
// every caller. Each is swapped for a placeholder of letters and digits,
// which the cleanup leaves alone, and put back at the end. A version number
// may follow the name ("C++17", "C# 12").
const KEEP_CODE = { "c++": "C++", "c#": "C#", "f#": "F#", ".net": ".NET", "asp.net": "ASP.NET" };
function maskTokens(text, kept, tag) {
  const slot = (v) => { kept.push(v); return `${tag}${kept.length - 1}Q`; };
  return text
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>()"'“”]*[^\s<>()"'“”.,;:!?]/gi, (m) => slot(m))
    .replace(/\b[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi, (m) => slot(m))
    .replace(/(?<![\w+#.])(c\+\+|c#|f#|asp\.net|\.net)(?![a-z_+#])/gi, (m) => slot(KEEP_CODE[m.toLowerCase()] || m));
}

/** Strip text down to the allowed style. Deterministic and idempotent.
 *  Keeps letters, numbers, spaces, the period, links, email addresses,
 *  "C++" / "C#" / "F#" / ".NET" / "ASP.NET", and the apostrophe inside
 *  contractions (removing it turns "don't" into "dont", which reads as broken
 *  rather than casual). A comma between two real clauses becomes a period; a
 *  comma inside a list or a date is simply dropped. Everything else becomes a
 *  period or nothing. */
export function sanitizeText(input) {
  if (!input) return "";
  const kept = [];
  let tag = "STYLEKEEP"; // never a word of the text itself
  while (String(input).toUpperCase().includes(tag)) tag += "X";
  let s = maskTokens(String(input), kept, tag);

  for (const [re, rep] of AI_TELLS) s = s.replace(re, rep);

  // Short codes whose slash is part of the word keep it: forms ask for "N/A"
  // by name, and "N or A" went out on 20 forms (U.S. Bank, DXC, 2026-11/12).
  const KEEP = [];
  s = s.replace(/\b(n\/a|ci\/cd|24\/7|i\/o|ui\/ux|tcp\/ip|a\/b)\b/gi, (m) => {
    KEEP.push(/^n\/a$/i.test(m) ? "N/A" : m);
    return `KEEPSLASH${KEEP.length - 1}Q`;
  });

  s = s
    .replace(/[‒–—―]/g, ". ") // figure/en/em dashes, horizontal bar end a thought
    // A dash inside a name ("the Software Engineer - Cloud job") is not a sentence end: AMP's letter read "the
    // Software Engineer. Cloud job" (nightly audit 2026-12-11).
    .replace(/(?<=\b[A-Z][A-Za-z]*)\s+-\s+(?=[A-Z][A-Za-z]*\b)(?!I\b)/g, " ")
    .replace(/\s+-\s+/g, ". ") // a spaced hyphen used as a dash
    .replace(/\s*[;:]\s*/g, ". ") // semicolon and colon end a thought
    .replace(/[!?]+/g, ".") // exclamations / questions become periods
    .replace(/…/g, ".") // ellipsis
    .replace(/^\s*[-*•·]\s+/gm, "") // bullet markers at line starts
    .replace(/[()[\]{}<>]/g, "") // brackets removed, content kept
    .replace(/[“”"]/g, "") // double quotes removed
    .replace(/[‘’]/g, "'") // curly single quotes -> straight apostrophe
    .replace(/'/g, (m, i, str) => {
      const prev = str[i - 1] || "";
      const next = str[i + 1] || "";
      return /[A-Za-z]/.test(prev) && /[A-Za-z]/.test(next) ? "'" : "";
    })
    .replace(/[&+/\\|~^#@%$*_=`]/g, (m) => (m === "&" ? " and " : m === "%" ? " percent" : m === "$" ? "" : m === "/" ? " or " : " "))
    .replace(/(\d),(?=\d)/g, "$1"); // 10,000 -> 10000

  // Commas: a period between two real clauses, dropped inside lists and dates.
  s = s.replace(/\s*,\s*/g, (m, i, str) => {
    const before = str.slice(0, i).split(/[.\n]/).pop().trim().split(/\s+/).filter(Boolean);
    const after = str.slice(i + m.length).split(/[.\n]/)[0].trim().split(/\s+/).filter(Boolean);
    // "and"/"but"/"so" start a new sentence only before a subject ("and I
    // liked it"); ", and an MCP server" in a list stays in it (xAI, 2026-11-10).
    const SUBJ = /^(i|we|you|they|it|he|she|this|that|my|our)$/i;
    // An opening phrase is not a clause: "At Compass Group, I used…" and "Before that at Compass Group, I led…" read
    // "At Compass Group. I used…" in 6 letters and answers (nightly audit 2026-12-11).
    const LEAD = /^(at|in|on|before|after|during|since|for|from|with|by|over|across|within|throughout|outside|unlike|like|as|when|while|until|once|today|now|recently|currently|previously|earlier|later|then|also|still|beyond|besides|through|right|most|more|in)$/i;
    // A clause that hangs on the next one ("If that changes, I will tell you early") is not a sentence either, with
    // its own subject or not: 1Password's answer read "If that changes. I will tell you early." (nightly audit
    // 2026-12-12).
    const HANGS = /^(if|unless|although|though|whenever|whether|because|when|while|once|after|before|since|until|as)$/i;
    const opener = HANGS.test(before[0] || "") || (LEAD.test(before[0] || "") && !before.some((w) => /^(i|we|you|they|he|she)$/i.test(w)));
    const clause = !opener && before.length >= 3 && after.length >= 3 && (SUBJ.test(after[0] || "") || (/^(so|but|and|then)$/i.test(after[0] || "") && SUBJ.test(after[1] || "")));
    return clause ? ". " : " ";
  });

  s = s
    .replace(/\s+\./g, ".") // no space before a period
    .replace(/(?<=[a-z0-9])\.(?=[A-Z])/g, ". ") // sentence boundary spacing, keeps Node.js and 3.5
    .replace(/\.\s*\.\s*(\.\s*)*/g, ". ") // collapse repeated periods
    .replace(/\s{2,}/g, " ") // collapse runs of spaces
    .replace(/^[\s.]+/, "") // no leading punctuation
    .replace(/(^|\. )([a-z])/g, (m, p, c) => p + c.toUpperCase()) // a new sentence starts with a capital
    .trimEnd();

  // The writer speaks as the person: a sentence about "the resume" or "the
  // profile" leaks its instructions ("The resume shows the parts of this I have
  // done", Partiful, 2026-11-10). "As my resume shows" is dropped from a
  // sentence; a sentence still about the resume is dropped whole.
  s = s.split(/(?<=\.)\s+/).map((x) => x.replace(/\b(as|like) (the|my) (resume|cv|profile) (shows|says|lists|notes)\b\s*/gi, "").replace(/^\s*([a-z])/, (m, c) => c.toUpperCase()))
    .filter((x) => /[a-z0-9]/i.test(x) && !/\b(the|my|your|this) (resume|cv|profile|job description)\b|\bresume (shows|says|lists)\b|\b(the|this) (job )?posting (says|mentions|lists|does not|doesn't)\b|\bin my notes\b|\bin front of me\b/i.test(x)).join(" ").trim();
  // "Which meant ..." left alone as a sentence joins the one before it.
  s = s.replace(/\.\s+(Which|Because) /g, (m, w) => ` ${w.toLowerCase()} `);
  s = s.replace(/KEEPSLASH(\d+)Q/gi, (m, i) => KEEP[Number(i)] ?? "");
  if (s && !/[.]$/.test(s)) s += ".";
  if (kept.length) s = s.replace(new RegExp(`${tag}(\\d+)Q`, "gi"), (m, i) => kept[Number(i)] ?? "");
  // An abbreviation's period is not a sentence end: "in the U.S. Through August" went out in 59 answers
  // (2026-12-09 audit). Only before a word that continues the sentence.
  s = s.replace(/\b(U\.S\.A?\.?|e\.g\.|i\.e\.|Inc\.|Corp\.|Ltd\.|vs\.|etc\.) (Through|Until|Till|And|Or|But|On|In|For|With|To|From|Since|By|As|At|Based|Without|Because|Under|After|Before|During|Citizen|Market|Work|Government|Team|Customers?|Office|Operations)\b/g, (m, abbr, w) => `${abbr} ${w.toLowerCase()}`);
  // A lone word after an abbreviation ends the same sentence: "I am authorized to work in the U.S. Now." went out
  // twice (1Password, Yobi, nightly audit 2026-12-12).
  s = s.replace(/\b(U\.S\.A?\.?|e\.g\.|i\.e\.|Inc\.|Corp\.|Ltd\.|etc\.) ([A-Z][a-z]+)(?=\.(\s|$))/g, (m, abbr, w) => `${abbr} ${w.toLowerCase()}`);
  return s;
}

/** Sanitize a multi-paragraph block (e.g. a cover letter), keeping paragraph
 *  breaks but cleaning each line. */
export function sanitizeBlock(input) {
  if (!input) return "";
  return String(input)
    .split(/\n{2,}/)
    .map((para) => sanitizeText(para.replace(/\n/g, " ")))
    .filter(Boolean)
    .join("\n\n");
}

/** How hard the text reads. avgWords = words per sentence, longShare = share
 *  of words with ten letters or more. simple = both within a ten year old's
 *  range (at most 14 words a sentence, at most one long word in ten). */
export function readability(text) {
  const sentences = String(text || "").split(/[.\n]+/).map((x) => x.trim()).filter(Boolean);
  const words = sentences.flatMap((x) => x.split(/\s+/).filter(Boolean));
  const avgWords = sentences.length ? words.length / sentences.length : 0;
  const long = words.filter((w) => w.replace(/[^A-Za-z]/g, "").length >= 10).length;
  const longShare = words.length ? long / words.length : 0;
  return { sentences: sentences.length, words: words.length, avgWords, longShare, simple: avgWords <= 14 && longShare <= 0.1 };
}

/** The style instructions handed to the model. Kept in one place so every
 *  generation function (resume, cover letter, answers) writes the same way. */
export const STYLE_PROMPT = [
  "Write like a normal person, not like a machine.",
  "Use the words a ten year old knows. Short sentences. One idea in each sentence.",
  "Say things in a simple way so anyone can understand them.",
  "The period is the only punctuation mark you may use. End every sentence with a period.",
  "Do not use commas, dashes, semicolons, colons, exclamation marks, question marks, parentheses, quotes, bullets, or symbols. Join list items with the word and.",
  "Do not use big words like leverage, robust, seamless, delve, furthermore, utilize, implement, optimize, facilitate, or phrases like I am excited to or passionate about.",
  "It is fine if the grammar is not perfect. Sound like a person typing in their own words.",
  "Be specific and honest. Do not invent facts that are not in the resume or profile.",
].join(" ");
