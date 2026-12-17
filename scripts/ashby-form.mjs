#!/usr/bin/env node
// ashby-form.mjs — an Ashby posting's application questions and options, from Ashby's public form endpoint (no sign-in).
//   node scripts/ashby-form.mjs <org> <jobPostingId>      e.g.  node scripts/ashby-form.mjs onebrief 69fc0327-0add-4d08-bd78-a8d93b558f8c
//   node scripts/ashby-form.mjs <ashby job URL>           e.g.  node scripts/ashby-form.mjs https://jobs.ashbyhq.com/onebrief/69fc0327-…
//   add --json for the raw response
const args = process.argv.slice(2).filter((a) => a !== "--json");
const m = String(args[0] || "").match(/jobs\.ashbyhq\.com\/([^/?#]+)\/([0-9a-f-]{36})/i);
const [org, id] = m ? [m[1], m[2]] : args;
if (!org || !id) { console.error("usage: node scripts/ashby-form.mjs <org> <jobPostingId>  (or an Ashby job URL)"); process.exit(1); }

const query = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    title applicationForm { sections { title fieldEntries { isRequired field } } } } }`;
const res = await fetch("https://jobs.ashbyhq.com/api/non-user-graphql", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ operationName: "ApiJobPosting", variables: { organizationHostedJobsPageName: org, jobPostingId: id }, query }),
});
if (!res.ok) { console.error(`Ashby answered ${res.status}`); process.exit(1); }
const body = await res.json();
if (process.argv.includes("--json")) { console.log(JSON.stringify(body, null, 2)); process.exit(0); }
const jp = body?.data?.jobPosting;
if (!jp) { console.error("No such open posting (closed, or a wrong org / id)."); process.exit(1); }
console.log(`${jp.title}\n`);
let n = 0;
for (const s of jp.applicationForm?.sections || []) {
  if (s.title) console.log(`— ${s.title}`);
  for (const e of s.fieldEntries || []) {
    const f = e.field || {};
    console.log(`${++n}. ${f.title}  [${f.type}${e.isRequired ? ", required" : ""}]`);
    for (const v of f.selectableValues || []) console.log(`     - ${v.label}`);
  }
}
