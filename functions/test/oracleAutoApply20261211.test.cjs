// Oracle Recruiting Cloud in auto-apply (2026-12-11): the page the runner opens and the form key the extension's
// content/oracle.js records under (oracle|<pod>|<requisition id>).
const test = require("node:test");
const assert = require("node:assert/strict");
const { applyUrlFor } = require("../lib/apply/autoApply.cjs");
const ledger = require("../lib/apply/ledger.cjs");

test("Oracle: the application's email step, in English", () => {
  const job = { source: "oracle", jobUrl: "https://ejof.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/22454", externalId: "22454" };
  assert.equal(applyUrlFor(job, new Map()), "https://ejof.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/22454/apply/email");
  const fr = { ...job, jobUrl: "https://hcgn.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/fr-CA/sites/CX_1/job/45959?utm=x" };
  assert.equal(applyUrlFor(fr, new Map()), "https://hcgn.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/45959/apply/email");
  assert.equal(applyUrlFor({ source: "oracle", jobUrl: "https://example.com/job/1" }, new Map()), "");
});

test("Oracle: form key by pod and requisition id, the same from the posting and from the apply step", () => {
  const a = ledger.formKeyFromUrl("https://EJOF.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/22454");
  const b = ledger.formKeyFromUrl("https://ejof.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/22454/apply/email");
  assert.deepEqual([a.source, a.org, a.postingId, a.formKey], ["oracle", "ejof", "22454", "oracle|ejof|22454"]);
  assert.equal(b.formKey, a.formKey);
  // A pod with no region in its host (JPMorgan Chase).
  const j = ledger.formKeyFromUrl("https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210804146/apply/email");
  assert.equal(j?.formKey, "oracle|jpmc|210804146");
});
