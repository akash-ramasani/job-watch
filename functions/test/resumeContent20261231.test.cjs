// Tailored resumes version 6 (Dec 31 2026): the resume prompt's answer held to its bullet counts, bold keywords,
// summary, skills and the Profile's projects. The first resume of the LaTeX version (Ocrolus) had two bullets a
// company and no summary, skills or projects, and the owner asked for the format before, with bold keywords.
// Run: npm test (in functions/)
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkDraft, finishRoles, finishProjects, scoreOf, generateDraft } = require("../lib/resumeContent.cjs");

const roles = [
  { company: "Northwind Logistics", title: "Software Engineer", endDate: "Present" },
  { company: "Contoso Health", title: "Software Engineer Intern", endDate: "Jul 2022" },
];
const isCurrent = (r) => /present/i.test(r.endDate || "");
const projects = [{ name: "Event Stream Monitor", link: "https://github.com/x/esm", techStack: "Python, Kafka" }];
const b = (n, bold = true) => Array.from({ length: n }, (_, i) => `Built thing ${i + 1} with ${bold ? "**Python**" : "Python"} for ${bold ? `**${i + 10}%**` : `${i + 10}%`} less`);
const good = {
  summary: "Backend engineer with **Python** and **AWS**.",
  skillGroups: [{ label: "Languages", skills: ["Python"] }],
  roles: [{ number: 1, bullets: b(5) }, { number: 2, bullets: b(4) }],
  projects: [{ name: "Event Stream Monitor", technologies: "Python, Kafka", bullets: ["Built a **Kafka** consumer"] }],
};
const rules = { roles, projects, isCurrent };

test("an answer with the counts, bold, summary, skills and projects has nothing to fix", () => {
  assert.deepEqual(checkDraft(good, rules), []);
});

async function generateWith(...answers) {
  const calls = [];
  const messages = [{ role: "user", content: "Target job description" }];
  const result = await generateDraft({
    messages, rules,
    async ask(prompt) {
      calls.push(prompt);
      const draft = answers.shift();
      if (draft instanceof Error) throw draft;
      return { raw: JSON.stringify(draft), draft };
    },
  });
  return { ...result, calls };
}

test("a complete 90% draft stops immediately", async () => {
  const result = await generateWith({ ...good, atsMatchPercent: 90 });
  assert.equal(result.calls.length, 1);
  assert.deepEqual(result.scores, [90]);
});

test("a well-formatted draft below 90% gets one revision with its actual missing qualifications", async () => {
  const first = {
    ...good, atsMatchPercent: 78,
    requirements: [{ need: "mandatory", covered: "partial", requirement: "Kubernetes administration" }],
    gaps: ["On-premises operations"],
  };
  const second = { ...good, atsMatchPercent: "92%", gaps: [] };
  const result = await generateWith(first, second);
  assert.deepEqual(result.scores, [78, 92]);
  assert.equal(result.attempt, 2);
  assert.equal(result.draft, second);
  const retry = result.calls[1];
  assert.equal(retry[0].content, "Target job description");
  assert.equal(retry[1].content, JSON.stringify(first));
  assert.match(retry[2].content, /78%.*90%/);
  assert.match(retry[2].content, /mandatory \(partial\): Kubernetes administration/);
  assert.match(retry[2].content, /On-premises operations/);
});

test("two attempts total, even when format and ATS both need fixing", async () => {
  const result = await generateWith({ ...good, summary: "", atsMatchPercent: 71 }, { ...good, atsMatchPercent: 86 });
  assert.equal(result.calls.length, 2);
  assert.match(result.calls[1].at(-1).content, /summary/);
  assert.match(result.calls[1].at(-1).content, /71%/);
  assert.equal(result.match, 86);
});

test("a higher match wins over cosmetic issues when both drafts contain all sections", async () => {
  const lessBold = { ...good, roles: [{ number: 1, bullets: b(5, false) }, good.roles[1]] };
  const first = { ...good, atsMatchPercent: 48 };
  const second = { ...lessBold, atsMatchPercent: 55 };
  const result = await generateWith(first, second);
  assert.equal(result.draft, second);
  assert.equal(result.attempt, 2);
  const tied = await generateWith(second, { ...good, atsMatchPercent: 55 });
  assert.equal(tied.attempt, 2);
  const lower = await generateWith(second, first);
  assert.equal(lower.attempt, 1);
});

test("a worse, broken or failed second attempt preserves the first resume and report", async () => {
  const first = { ...good, atsMatchPercent: 89.8 };
  for (const revision of [{ ...good, atsMatchPercent: 78 }, { ...good, roles: [], atsMatchPercent: 99 }, null, new Error("timeout")]) {
    const result = await generateWith(first, revision);
    assert.equal(result.calls.length, 2);
    assert.equal(result.attempt, 1);
    assert.equal(result.draft, first);
    assert.equal(result.match, 89.8);
  }
});

test("an invalid score or high-scoring draft missing a required section also gets a correction", async () => {
  for (const draft of [null, good, { ...good, atsMatchPercent: 110 }, { ...good, summary: "", atsMatchPercent: 97 }]) {
    const result = await generateWith(draft, { ...good, atsMatchPercent: 93 });
    assert.equal(result.calls.length, 2);
    assert.equal(result.match, 93);
  }
});

test("the Ocrolus answer: two bullets a company, no summary, skills or projects, no bold", () => {
  const bad = { roles: [{ number: 1, bullets: b(2, false) }, { number: 2, bullets: b(2, false) }] };
  const p = checkDraft(bad, rules).join("\n");
  assert.match(p, /"summary" is empty/);
  assert.match(p, /"skillGroups" is empty/);
  assert.match(p, /EXPERIENCE 1 \(Software Engineer at Northwind Logistics\) has 2 bullets; it needs 5–6 \(current company/);
  assert.match(p, /EXPERIENCE 2 .* has 2 bullets; it needs 4–5 \(previous company/);
  assert.match(p, /2 bullets have no \*\*bold\*\*/);
  assert.match(p, /The project "Event Stream Monitor" from MY CURRENT RESUME is missing/);
});

test("labels for proposed claims are refused, and an answer that is not JSON scores worst", () => {
  const labelled = { ...good, roles: [{ number: 1, bullets: [...b(4), "*Proposed, to confirm:* Led **incident reviews**"] }, { number: 2, bullets: b(4) }] };
  assert.match(checkDraft(labelled, rules).join("\n"), /says "Proposed"/);
  assert.equal(checkDraft(null, rules).length, 1);
  assert.ok(scoreOf(null, ["x"]) > scoreOf({}, Array(20).fill("x")));
});

test("counts still short are made up with the user's own points not already said; too many are cut", () => {
  const own = [["Cut the nightly batch from 3 hours to 40 minutes with Airflow", "Wrote PostgreSQL schemas for the tracking API", "Set up GitHub Actions CI"], ["Developed REST APIs in Spring Boot", "Added Redis caching, 35% faster"]];
  const draft = { roles: [{ number: 1, bullets: ["Re-architected the **nightly batch** from 3 hours to 40 minutes on **Airflow**", "x **a**", "y **b**"] }, { number: 2, bullets: b(7) }] };
  const { bullets, toppedUp } = finishRoles(draft, { roles, ownPoints: own, isCurrent });
  assert.equal(bullets[0].length, 5); // 3 + two own points (the Airflow one was already said)
  assert.ok(!bullets[0].includes(own[0][0]));
  assert.ok(bullets[0].includes(own[0][1]) && bullets[0].includes(own[0][2]));
  assert.equal(bullets[1].length, 5); // 7 cut to the maximum
  assert.equal(toppedUp, 2);
});

test("every Profile project is kept, with its link; one the answer left out comes back with its own points", () => {
  const kept = finishProjects(good, { projects, ownPoints: [["Kafka consumer of click events"]] });
  assert.equal(kept.length, 1);
  assert.equal(kept[0].link, "https://github.com/x/esm");
  const back = finishProjects({ projects: [{ name: "New Idea", bullets: ["Built **X**"] }] }, { projects, ownPoints: [["Kafka consumer of click events"]] });
  assert.deepEqual(back.map((p) => p.name), ["New Idea", "Event Stream Monitor"]);
  assert.deepEqual(back[1].bullets, ["Kafka consumer of click events"]);
});
