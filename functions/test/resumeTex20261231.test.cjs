// The resume prompt's LaTeX (tailored resumes version 5, Dec 31 2026): the answer is read, the document is held to
// the Profile and the prompt's bullet counts, and the PDF's pages are counted.
// Run: npm test (in functions/)
const test = require("node:test");
const assert = require("node:assert/strict");
const { splitTexAnswer, checkResumeBody, pdfPageCount, braceArgs } = require("../lib/resumeTex.cjs");

const roles = [
  { company: "Northwind Logistics", title: "Software Engineer", startDate: "Mar 2023", endDate: "Present", location: "Remote" },
  { company: "Contoso Health", title: "Software Engineer Intern", startDate: "Jan 2021", endDate: "Jul 2022", location: "Hyderabad, India" },
];
const education = [{ institution: "Example State University", degree: "Master of Science in Computer Science" }];
const contact = { name: "Jordan Example", email: "jordan@example.com", phone: "+1 (555) 010-0199", github: "https://github.com/jordan-example", linkedin: "" };
const isCurrent = (r) => /present/i.test(r.endDate || "");
const items = (n) => Array.from({ length: n }, (_, i) => `\\resumeItem{Did thing ${i + 1} with \\textbf{Python} for 30\\% less}`).join("\n");
const body = ({ a = 5, b = 4, dates = "Mar 2023 -- Present", title = "Software Engineer", extra = "" } = {}) => String.raw`\begin{document}
\definecolor{accent}{RGB}{31,56,100}
\begin{center}{\LARGE \textbf{Jordan Example}}\\ Seattle, WA | +1 (555) 010-0199 | \href{mailto:jordan@example.com}{jordan@example.com} | \href{https://github.com/jordan-example}{github.com/jordan-example}\end{center}
${extra}
\section{Professional Experience}
\resumeSubHeadingListStart
\resumeSubheading{Northwind Logistics}{${dates}}{${title}}{Remote}
\resumeItemListStart
${items(a)}
\resumeItemListEnd
\resumeSubheading{Contoso Health}{Jan 2021 -- Jul 2022}{Software Engineer Intern}{Hyderabad, India}
\resumeItemListStart
${items(b)}
\resumeItemListEnd
\resumeSubHeadingListEnd
\section{Projects}
\resumeSubHeadingListStart
\resumeProjectHeading{\textbf{Event Monitor}}{}
\resumeItemListStart
${items(2)}
\resumeItemListEnd
\resumeSubHeadingListEnd
\section{Education}
\resumeSubHeadingListStart
\resumeSubheading{Example State University}{}{Master of Science in Computer Science}{}
\resumeSubHeadingListEnd
\end{document}`;
const check = (b) => checkResumeBody(b, { roles, education, contact, isCurrent });

test("a document that keeps the Profile and the prompt's counts has nothing to fix", () => {
  const r = check(body());
  assert.deepEqual(r.fatal, []);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.bullets, [5, 4]);
});

test("bullets are counted per employer, project bullets apart: 5–6 for the current company, 4–5 for each previous one", () => {
  const r = check(body({ a: 7, b: 3 }));
  assert.deepEqual(r.bullets, [7, 3]);
  assert.equal(r.fatal.length, 0);
  assert.match(r.problems.join("\n"), /Software Engineer at Northwind Logistics has 7 bullets; the prompt asks for 5–6/);
  assert.match(r.problems.join("\n"), /Contoso Health has 3 bullets; the prompt asks for 4–5/);
});

test("a changed designation or duration cannot be sent", () => {
  assert.match(check(body({ title: "Senior Software Engineer II" })).fatal.join("\n"), /designation must be exactly "Software Engineer"|has no \\resumeSubheading/);
  assert.match(check(body({ dates: "Mar 2022 -- Present" })).fatal.join("\n"), /duration must be exactly as given/);
  assert.match(check(body({ dates: "Mar 2023 -- Dec 2026" })).fatal.join("\n"), /must end in Present/);
});

test("education, name, email and phone must be there as given", () => {
  const noSchool = body().replace("Master of Science in Computer Science", "MS Computer Science");
  assert.match(check(noSchool).fatal.join("\n"), /education section must keep "Master of Science in Computer Science"/);
  assert.match(check(body().replace(/jordan@example\.com/g, "j@example.com")).fatal.join("\n"), /email jordan@example\.com/);
  assert.match(check(body().replace("+1 (555) 010-0199", "")).fatal.join("\n"), /phone/);
  assert.match(check(body().replace(/github\.com\/jordan-example/g, "")).problems.join("\n"), /link https:\/\/github\.com\/jordan-example/);
});

test("packages, other fonts and file access are refused before compiling", () => {
  assert.match(check(body({ extra: "\\usepackage{xcolor}" })).fatal.join("\n"), /must not load packages/);
  assert.match(check(body({ extra: "\\fontfamily{phv}\\selectfont" })).fatal.join("\n"), /other fonts/);
  assert.match(check(body({ extra: "\\input{/etc/passwd}" })).fatal.join("\n"), /read or write files/);
});

test("the answer's two parts are read, with fences, stray text, or no TEX markers", () => {
  const raw = `<<<REPORT\n{"atsMatchPercent": 72, "illustrativeClaims": ["a"]}\nREPORT>>>\n<<<TEX\n\`\`\`latex\n${body()}\n\`\`\`\nTEX>>>`;
  const got = splitTexAnswer(raw);
  assert.equal(got.report.atsMatchPercent, 72);
  assert.ok(got.body.startsWith("\\begin{document}") && got.body.endsWith("\\end{document}"));
  const bare = splitTexAnswer(`Here it is.\n<<<REPORT\n{"atsMatchPercent": 60,}\nREPORT>>>\n${body()}\nThanks`);
  assert.equal(bare.report.atsMatchPercent, 60); // repaired JSON
  assert.ok(bare.body.endsWith("\\end{document}"));
  assert.deepEqual(splitTexAnswer("nothing").report, {});
  assert.equal(splitTexAnswer("nothing").body, "");
});

test("brace groups nest and skip escaped braces", () => {
  assert.deepEqual(braceArgs("{a{b}c}{\\}d}", 0, 2).args, ["a{b}c", "\\}d"]);
  assert.equal(braceArgs("{a", 0, 1), null);
});

test("pages are read from a compressed page tree", () => {
  const zlib = require("node:zlib");
  const obj = zlib.deflateSync(Buffer.from("<</Type/Page/Parent 3 0 R>> <</Type/Page/Parent 3 0 R>> <</Type/Pages/Count 2/Kids[1 0 R 2 0 R]>>"));
  const pdf = Buffer.concat([Buffer.from("%PDF-1.5\n8 0 obj <</Type/ObjStm/Filter/FlateDecode>> stream\n"), obj, Buffer.from("\nendstream endobj\n%%EOF")]);
  assert.equal(pdfPageCount(pdf), 2);
});

test("labels for proposed claims stay off the resume (it is sent as written)", () => {
  assert.match(check(body({ extra: "\\resumeItem{\\textit{Proposed, to confirm:} Led incident reviews}" })).problems.join("\n"), /says "proposed"/);
  assert.match(check(body({ extra: "Kubernetes (to confirm)" })).problems.join("\n"), /says "to confirm"/);
  assert.deepEqual(check(body()).problems, []);
});

test("section 9: some bold in the bullets and a subtle colour", () => {
  const plain = body().replace(/\\textbf\{Python\}/g, "Python");
  assert.match(check(plain).problems.join("\n"), /No bullet has anything in bold/);
  const grey = body().replace("\\definecolor{accent}{RGB}{31,56,100}", "");
  assert.match(check(grey).problems.join("\n"), /uses no colour/);
  assert.match(check(grey.replace("\\begin{center}", "\\color{black}\\begin{center}")).problems.join("\n"), /uses no colour/);
});
