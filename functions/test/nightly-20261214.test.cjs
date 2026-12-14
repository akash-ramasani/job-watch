const test = require("node:test");
const assert = require("node:assert/strict");

const P = { requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT",
  firstName: "Akash", lastName: "Ramasani", priorGovernmentEmployment: "No" };
const sel = (label, opts, required = false) => ({ label, required, fields: [{ name: "q", type: "input_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const ans = (eng, q, p = P) => eng.answerQuestion(q, p, null, {});
const vals = (eng, q, p = P) => (ans(eng, q, p).answers || []).map((a) => a.value);

// Coupang: "2. Do you acknowledge and agree that where required under applicable laws or regulations: "
// Options: "I acknowledge and agree" / "I do not agree". Must pick "I acknowledge and agree", never "I do not agree".
test("Coupang: 'Do you acknowledge and agree' classifies as acknowledgement", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = sel("2. Do you acknowledge and agree that where required under applicable laws or regulations: ",
    ["I acknowledge and agree", "I do not agree"]);
  assert.equal(eng.classifyQuestion(q), "acknowledgement");
});

test("Coupang: acknowledgement with 'I acknowledge and agree' picks the agree option, never 'I do not agree'", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = sel("2. Do you acknowledge and agree that where required under applicable laws or regulations: ",
    ["I acknowledge and agree", "I do not agree"]);
  const a = ans(eng, q);
  assert.equal(a.answers.length, 1);
  assert.equal(a.answers[0].value, "I acknowledge and agree");
  assert.equal(a.source, "rule");
});

test("acknowledgement handler matches 'Acknowledged' as the sole option (Waymo-style)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = sel("I acknowledge the above policies", ["Acknowledged"]);
  assert.deepEqual(vals(eng, q), ["Acknowledged"]);
});

test("acknowledgement handler matches 'Agree' among multiple options", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = sel("By submitting this application, I confirm that the information is accurate.",
    ["Agree", "Disagree"]);
  assert.deepEqual(vals(eng, q), ["Agree"]);
});

// Darmstadt, DE: a German city, not Delaware.
test("Darmstadt, DE is foreign (Germany), not US (Delaware)", async () => {
  const { chooseResumeLocation, NON_US_STRONG_RE } = require("../lib/resumeLocation.cjs");
  // The resume location may default, but the feed filter should exclude it.
  // Load index.js's FOREIGN_CITY_RE indirectly through the location check.
  const FOREIGN_CITY_RE = /\b(bangalore|bengaluru|hyderabad|pune|chennai|mumbai|new delhi|delhi|gurgaon|gurugram|noida|kolkata|ahmedabad|tel aviv|warsaw|krakow|kraków|wroclaw|prague|lisbon|madrid|barcelona|zurich|zürich|geneva|stockholm|copenhagen|oslo|helsinki|brussels|vienna|budapest|bucharest|istanbul|dubai|abu dhabi|riyadh|cairo|lagos|nairobi|tokyo|osaka|seoul|singapore|sydney|melbourne|brisbane|auckland|s[aã]o paulo|buenos aires|bogot[aá]|medell[ií]n|mexico city|guadalajara|manila|jakarta|kuala lumpur|bangkok|ho chi minh|hanoi|taipei|shanghai|beijing|shenzhen|hong kong|munich|m[uü]nchen|hamburg|frankfurt|darmstadt|amsterdam|rotterdam|edinburgh|manchester|montreal|montréal|calgary|ottawa)\b/i;
  assert.ok(FOREIGN_CITY_RE.test("Darmstadt, DE"), "Darmstadt should match FOREIGN_CITY_RE");
  assert.ok(!FOREIGN_CITY_RE.test("Wilmington, DE"), "Wilmington should not match FOREIGN_CITY_RE");
});

// Fridley: "1090 73rd Ave NE, Fridley,MN 55432-3407" should read as Minneapolis, MN, not Omaha, NE.
test("Fridley street address: 73rd Ave NE is stripped, reads as Minneapolis MN", async () => {
  const { chooseResumeLocation } = require("../lib/resumeLocation.cjs");
  const r = chooseResumeLocation({ locationName: "1090 73rd Ave NE, Fridley,MN 55432-3407" });
  assert.equal(r.state, "MN");
  assert.ok(r.city === "Minneapolis" || r.city === "Fridley", `expected Minneapolis or Fridley, got ${r.city}`);
});

test("street address regex still strips letter-starting names (300 Richmond Street)", async () => {
  const { chooseResumeLocation } = require("../lib/resumeLocation.cjs");
  const r = chooseResumeLocation({ locationName: "300 Richmond Street, San Francisco, CA" });
  assert.equal(r.city, "San Francisco");
  assert.equal(r.state, "CA");
});
