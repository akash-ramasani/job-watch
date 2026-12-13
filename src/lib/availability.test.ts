// The standard answers for "Availability / start date" (src/lib/availability.ts). Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AVAILABILITY_OPTIONS, standardAvailability } from "./availability.ts";

// The list the server's copy of the rules is checked against too (functions/test/standardAvailability20261212.test.cjs).
const cases: [string, string][] = JSON.parse(readFileSync(new URL("../../functions/test/fixtures/availability.json", import.meta.url), "utf8"));

test("whatever an account saved is shown as the nearest standard answer, the same one the server reads", () => {
  assert.ok(cases.length > 30);
  for (const [typed, want] of cases) assert.equal(standardAvailability(typed), want, JSON.stringify(typed));
});

test("each standard answer stays itself, and nothing typed is no answer", () => {
  for (const o of AVAILABILITY_OPTIONS) assert.equal(standardAvailability(o), o);
  assert.equal(standardAvailability(null), "");
  assert.equal(standardAvailability(undefined), "");
});
