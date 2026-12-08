// Profile > Availability / start date drives every start-date question the same way (2026-12-07: "2 weeks" gave
// "Immediately" in pick lists, the next Monday in date pickers, and "1 week" as the notice period).
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfileForJob } = require("../lib/apply/ashby.cjs");

test("a 2-week availability: date pickers, pick lists and the notice period all agree", async () => {
  const ae = await import("../lib/apply/answer-engine.mjs");
  const profile = (availability, todayISO) => ({ ...buildProfileForJob({ availability }, {}, { companyName: "Acme", jobTitle: "SWE" }), todayISO });
  const val = (p, label, field) => ae.answerQuestion({ label, required: true, fields: [field] }, p, null).answers[0]?.value;
  const sel = (o) => ({ name: "q", type: "multi_value_single_select", values: o.map((x) => ({ label: x, value: x })) });
  const date = { name: "q", type: "input_date" }, text = { name: "q", type: "input_text" };

  const mon = profile("2 weeks", "2026-12-07"), tue = profile("2 weeks", "2026-12-08");
  // The first Monday at least two weeks out.
  assert.equal(val(mon, "Earliest start date", date), "2026-12-21");
  assert.equal(val(tue, "Earliest start date", date), "2026-12-28");
  assert.equal(val(mon, "What is your earliest start date?", text), "December 21, 2026");
  assert.equal(val(mon, "When can you start?", text), "2 weeks");
  // Pick lists: the option that holds two weeks, never "Immediately".
  assert.equal(val(mon, "When can you start?", sel(["Immediately", "Within 2 weeks", "1 month+"])), "Within 2 weeks");
  assert.equal(val(mon, "When can you start?", sel(["Immediately", "1-2 weeks", "3-4 weeks"])), "1-2 weeks");
  assert.equal(val(mon, "When can you start?", sel(["Immediately", "Less than 1 week", "2-4 weeks", "1-2 months"])), "2-4 weeks");
  assert.equal(val(mon, "What is your notice period?", text), "2 weeks");
  assert.equal(val(mon, "What is your notice period?", sel(["None", "1 week", "2 weeks", "1 month"])), "2 weeks");

  // Immediately: as before.
  const now = profile("Immediately", "2026-12-07");
  assert.equal(val(now, "Earliest start date", date), "2026-12-14");
  assert.equal(val(now, "When can you start?", sel(["Immediately", "Within 2 weeks"])), "Immediately");
  assert.equal(now.noticePeriod, "None, available immediately");
});
