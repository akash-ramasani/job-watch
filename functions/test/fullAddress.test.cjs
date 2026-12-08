// A box asking for the whole address gets the whole address; one asking for a part gets that part
// (Boomi's "What is your mailing address? (Street address, City, State/Province, Postal/Zip Code, etc)" got
// "San Francisco, California", and "Street address" boxes got only the street line, 2026-12-07).
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { addressLine1: "1025 Sutter St", addressLine2: "Apt 20", city: "San Francisco", region: "California", postalCode: "94109" };
const FULL = "1025 Sutter St, Apt 20, San Francisco, CA 94109";

test("one address box gets street, unit, city, state and ZIP; split forms get each part", async () => {
  const { mapForm } = await import("../lib/apply/answer-engine.mjs");
  const box = (label, name = label) => ({ label, fields: [{ name, type: "input_text" }] });
  const ans = (qs) => Object.fromEntries(mapForm(qs, P).answers.map((a) => [a.label, a.answers[0]?.value]));
  for (const l of ["What is your mailing address? (Street address, City, State/Province, Postal/Zip Code, etc)", "Street address", "Address",
    "What is your current address?", "Legal Address:", "Please provide your full address including City and State:", "Home Address (Street, City, State, Zip)"])
    assert.equal(ans([box(l)])[l], FULL, l);
  // The form has its own City / State boxes: the address box is the street line.
  assert.deepEqual(ans([box("Street address"), box("City"), box("State")]), { "Street address": "1025 Sutter St", City: "San Francisco", State: "California" });
  // Parts of the address.
  assert.equal(ans([box("Home Address - City")])["Home Address - City"], "San Francisco");
  assert.equal(ans([box("Home Address Zip Code")])["Home Address Zip Code"], "94109");
  assert.equal(ans([box("What is the first line of your address?")])["What is the first line of your address?"], "1025 Sutter St");
  assert.equal(ans([box("What is the second line of your address (if relevant)?")])["What is the second line of your address (if relevant)?"], "Apt 20");
  assert.equal(ans([box("If located in the US, in what city and state do you reside?")])["If located in the US, in what city and state do you reside?"], "San Francisco, California");
});

test("not an address box: email, a verb", async () => {
  const { classifyQuestion } = await import("../lib/apply/answer-engine.mjs");
  assert.notEqual(classifyQuestion({ label: "Email address" }), "fullAddress");
  assert.equal(classifyQuestion({ label: "How would you address a conflict with a coworker?" }), null);
});
