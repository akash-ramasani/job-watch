// 2026-12-11: "based in <city> or open to relocate" questions agree with the city the form's Location box and the
// tailored resume give (the job's own city, profile.presentedCity). Vay: Location and resume said Austin, and
// "I'm open to relocation to Las Vegas" went in.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfileForJob } = require("../lib/apply/ashby.cjs");

const VAY_Q = "This position is based in Austin or Las Vegas. Please can you confirm you are already located in one of these cities, or open to relocate. We cannot hire people remotely outside of Austin and Las Vegas.";
const VAY_OPTS = ["Yes, I’m already based in Las Vegas or in a commutable distance", "Yes, I’m already based in Austin or in a commutable distance", "I’m open to relocation to Las Vegas", "No, I’m neither based in Las Vegas or Austin, nor looking to relocate"];
const user = { city: "San Francisco", region: "CA", country: "United States", willingToRelocate: "Yes" };
const q = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((l, i) => ({ label: l, value: String(i) })) }] });
async function pick(u, locationName, label, opts) {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const P = buildProfileForJob(u, { roles: [] }, { title: "Engineer", companyName: "Acme", locationName });
  const v = eng.answerQuestion(q(label, opts), P, null).answers?.[0]?.value;
  return v == null ? null : opts[Number(v)];
}

test("the profile knows the city the form and the resume give", () => {
  assert.equal(buildProfileForJob(user, { roles: [] }, { locationName: "Austin or Las Vegas" }).presentedCity, "Austin");
  assert.equal(buildProfileForJob(user, { roles: [] }, { locationName: "New York, NY" }).presentedCity, "New York");
  assert.equal(buildProfileForJob({ ...user, locationStrategy: "profile" }, { roles: [] }, { locationName: "New York, NY" }).presentedCity, "");
});

test("Vay: already based in Austin, as the Location box and the resume say", async () => {
  assert.equal(await pick(user, "Austin or Las Vegas", VAY_Q, VAY_OPTS), "Yes, I’m already based in Austin or in a commutable distance");
});

test("the job's other city is the form's city: that option instead", async () => {
  assert.equal(await pick(user, "Las Vegas, NV", VAY_Q, VAY_OPTS), "Yes, I’m already based in Las Vegas or in a commutable distance");
});

test("no option names the form's city: willing to relocate, as before", async () => {
  const opts = ["Yes, I’m already based in Denver", "I’m open to relocation", "No"];
  assert.equal(await pick(user, "Austin, TX", "Are you based in Denver or open to relocate?", opts), "I’m open to relocation");
});

test("the person's own city everywhere (locationStrategy profile): willing to relocate, as before", async () => {
  assert.equal(await pick({ ...user, locationStrategy: "profile" }, "Austin or Las Vegas", VAY_Q, VAY_OPTS), "I’m open to relocation to Las Vegas");
});

test("a 'not based in <city>' option is never the pick", async () => {
  const opts = ["No, I am not based in Austin but willing to relocate", "Yes, I live in Austin", "No"];
  assert.equal(await pick(user, "Austin, TX", "Are you located in Austin, or willing to relocate?", opts), "Yes, I live in Austin");
});
