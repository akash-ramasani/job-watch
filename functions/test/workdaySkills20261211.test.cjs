// Workday "Type to Add Skills": up to 20 of the resume's skills, the ones the posting names first (it was the
// resume's first 10, whatever the job asked for).
const test = require("node:test");
const assert = require("node:assert/strict");
const { presetFill } = require("../lib/apply/generic.cjs");

const SKILLS = ["TypeScript", "Python", "JavaScript", "SQL", "Java", "Node.js", "Fastify", "FastAPI", "Flask", "Spring Boot", "REST APIs", "WebSockets", "Temporal", "Docker", "Kubernetes", "Terraform", "GitHub Actions", "Linux", "PostgreSQL", "Firestore", "Prometheus", "Grafana", "React", "Tailwind CSS", "C#", "AWS (App Runner, ECS)"];
const q = { path: "type-to-add-skills:typeahead#1", label: "Type to Add Skills", required: true, fields: [{ name: "s", type: "String" }] };
const dom = { widget: "typeahead", type: "typeahead" };

test("skills: up to 20, the posting's own first", () => {
  const jd = "<p>We use <b>Kubernetes</b>, Terraform and Go. Experience with PostgreSQL and React is a plus. Javadoc a plus.</p>";
  const f = presetFill(q, dom, { skills: SKILLS }, null, { source: "workday", jobText: jd });
  assert.equal(f.kind, "multi");
  assert.equal(f.values.length, 20);
  assert.deepEqual(f.values.slice(0, 4), ["Terraform", "PostgreSQL", "React", "Kubernetes"].sort((a, b) => SKILLS.indexOf(a) - SKILLS.indexOf(b)));
  assert.ok(!f.values.includes("AWS (App Runner, ECS)"));
  // "Java" is not named by "Javadoc"; "SQL" is not named by "PostgreSQL".
  assert.ok(f.values.indexOf("Java") > 3 && f.values.indexOf("SQL") > 3);
});

test("skills: no posting text keeps the resume's order", () => {
  const f = presetFill(q, dom, { skills: SKILLS }, null, { source: "workday" });
  assert.deepEqual(f.values.slice(0, 3), ["TypeScript", "Python", "JavaScript"]);
  assert.equal(f.values.length, 20);
});
