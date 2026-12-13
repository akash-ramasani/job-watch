// A month of a year as the schools list holds it (src/lib/monthYear.ts). Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { MONTHS, formatMonthYear, parseMonthYear, yearIn } from "./monthYear.ts";

test("a picked month is saved as the schools already hold theirs: \"Aug 2024\"", () => {
  assert.equal(formatMonthYear({ month: 7, year: 2024 }), "Aug 2024");
  assert.equal(formatMonthYear({ month: 0, year: 2016 }), "Jan 2016");
  assert.equal(formatMonthYear({ month: 11, year: 2030 }), "Dec 2030");
});

test("every month the picker writes is read back as the same month", () => {
  for (let month = 0; month < 12; month++) assert.deepEqual(parseMonthYear(formatMonthYear({ month, year: 2026 })), { month, year: 2026 }, MONTHS[month]);
});

test("what people typed before the picker is understood", () => {
  assert.deepEqual(parseMonthYear("Aug 2024"), { month: 7, year: 2024 });
  assert.deepEqual(parseMonthYear("August 2024"), { month: 7, year: 2024 });
  assert.deepEqual(parseMonthYear("aug 2024"), { month: 7, year: 2024 });
  assert.deepEqual(parseMonthYear("Sept. 2019"), { month: 8, year: 2019 });
  assert.deepEqual(parseMonthYear("May, 2026"), { month: 4, year: 2026 });
  assert.deepEqual(parseMonthYear("  Jul 2016 "), { month: 6, year: 2016 });
  assert.deepEqual(parseMonthYear("2024-08"), { month: 7, year: 2024 });
  assert.deepEqual(parseMonthYear("2024-08-15"), { month: 7, year: 2024 });
  assert.deepEqual(parseMonthYear("08/2024"), { month: 7, year: 2024 });
  assert.deepEqual(parseMonthYear("8/2024"), { month: 7, year: 2024 });
});

test("text that names no month is not guessed at", () => {
  for (const t of ["", "   ", "2024", "Present", "Expected 2027", "Fall 2024", "13/2024", "2024-00", "Aug 24", "Augustus 2024", "Aug 3024", null, undefined])
    assert.equal(parseMonthYear(t), null, String(t));
});

test("the picker opens on the year a text names, when it names no month", () => {
  assert.equal(yearIn("2024"), 2024);
  assert.equal(yearIn("Expected 2027"), 2027);
  assert.equal(yearIn("Fall 2019 (transfer)"), 2019);
  assert.equal(yearIn("Present"), null);
  assert.equal(yearIn(""), null);
  assert.equal(yearIn(null), null);
});
