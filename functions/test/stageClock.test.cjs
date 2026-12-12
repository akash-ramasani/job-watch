// The stage clock (lib/stageClock.cjs): minutes from published to submitted,
// by stage, per board and per Pacific day.
const test = require("node:test");
const assert = require("node:assert/strict");
const sc = require("../lib/stageClock.cjs");

const MIN = 60000;
const T0 = Date.parse("2026-12-03T20:00:00Z"); // noon Pacific, Dec 3
// A row from its stage minutes: published, then +seen, +scored, +started, +submitted.
function row(source, [a, b, c, d], at = T0, id) {
  const publishedMs = at, seenMs = publishedMs + a * MIN, scoredMs = seenMs + b * MIN, startedMs = scoredMs + c * MIN;
  return { id: id || `${source}-${at}-${a}-${b}-${c}-${d}`, source, publishedMs, seenMs, scoredMs, startedMs, submittedMs: startedMs + d * MIN };
}

test("quantile is the lower nearest rank, and null for nothing", () => {
  assert.equal(sc.quantile([], 0.5), null);
  assert.equal(sc.quantile([5], 0.9), 5);
  assert.equal(sc.quantile([4, 1, 3, 2], 0.5), 2);
  assert.equal(sc.quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0.9), 10);
});

test("toMs reads Timestamps, ISO strings, numbers and dates", () => {
  assert.equal(sc.toMs({ toMillis: () => 42 }), 42);
  assert.equal(sc.toMs("2026-12-03T20:00:00Z"), T0);
  assert.equal(sc.toMs(new Date(T0)), T0);
  assert.equal(sc.toMs({ _seconds: 10, _nanoseconds: 5e8 }), 10500);
  assert.equal(sc.toMs(null), 0);
  assert.equal(sc.toMs("not a date"), 0);
});

test("the day is the Pacific day of the submit, summer and winter", () => {
  assert.equal(sc.dayKey(Date.parse("2026-12-04T07:59:00Z")), "2026-12-03");
  assert.equal(sc.dayKey(Date.parse("2026-12-04T08:00:00Z")), "2026-12-04");
  assert.equal(sc.dayKey(Date.parse("2026-07-04T06:59:00Z")), "2026-07-03");
  assert.equal(sc.dayKey(Date.parse("2026-12-04T07:59:00Z"), { tzOffsetMinutes: 0 }), "2026-12-04");
  assert.equal(sc.dayKey(Date.parse("2026-12-04T03:00:00Z"), { tzOffsetMinutes: -480 }), "2026-12-03");
});

test("each stage is the minutes between two moments", () => {
  const s = sc.stageMinutes(row("Greenhouse", [7, 1, 2, 3]));
  assert.equal(s.source, "greenhouse");
  assert.deepEqual(s.m, { seen: 7, scored: 1, started: 2, submitted: 3, total: 13 });
  assert.equal(s.late, false);
});

test("Workday gives no publish time: it is taken as 3 minutes before the job was seen", () => {
  const s = sc.stageMinutes(row("workday", [0, 1, 2, 4]));
  assert.equal(s.m.seen, 3);
  assert.equal(s.m.total, 10);
  assert.equal(s.assumed, true);
  assert.equal(sc.stageMinutes(row("greenhouse", [7, 1, 2, 3])).assumed, undefined);
  assert.equal(s.m.scored, 1);
  assert.equal(s.m.submitted, 4);
});

test("a missing moment makes its stages unknown, not zero", () => {
  const r = row("ashby", [3, 1, 1, 2]);
  r.scoredMs = 0;
  const s = sc.stageMinutes(r);
  assert.equal(s.m.scored, null);
  assert.equal(s.m.started, null);
  assert.equal(s.m.seen, 3);
  assert.equal(s.m.total, 7);
});

test("a small negative is clock skew and counts as zero; a large one drops the row", () => {
  const skew = row("greenhouse", [-2, 1, 1, 1]);
  assert.equal(sc.stageMinutes(skew).m.seen, 0);
  const back = row("greenhouse", [5, 1, 1, 1]);
  back.startedMs = back.scoredMs - 30 * MIN; // scored again after the form was opened
  assert.equal(sc.stageMinutes(back).drop, "negative started");
  assert.equal(sc.stageMinutes({ source: "ashby", startedMs: T0 }).drop, "no submit time");
});

test("a job rewritten after it was applied to loses publish and seen, keeps the rest", () => {
  const r = row("greenhouse", [6, 1, 1, 2]);
  r.publishedMs += 3 * 24 * 60 * MIN; // the board edited the posting three days later
  r.seenMs += 3 * 24 * 60 * MIN;
  const s = sc.stageMinutes(r);
  assert.equal(s.drop, undefined);
  assert.equal(s.m.seen, null);
  assert.equal(s.m.scored, null);
  assert.equal(s.m.total, null);
  assert.equal(s.m.started, 1);
  assert.equal(s.m.submitted, 2);
});

test("a publish time later than first seen (an edit) is unknown", () => {
  const r = row("ashby", [3, 1, 1, 1]);
  r.publishedMs = r.seenMs + 20 * MIN;
  const s = sc.stageMinutes(r);
  assert.equal(s.m.seen, null);
  assert.equal(s.m.total, null);
  assert.equal(s.m.scored, 1);
});

test("over 24 hours end to end is late: counted apart, not in the medians", () => {
  const out = sc.computeStageClock([
    row("greenhouse", [5, 1, 1, 1]),
    row("greenhouse", [7, 1, 1, 1]),
    row("greenhouse", [9, 1, 1, 1]),
    row("greenhouse", [5, 1, 30 * 60, 1]),
  ]);
  const g = out.range.greenhouse;
  assert.equal(g.n, 3);
  assert.equal(g.late, 1);
  assert.deepEqual(g.seen, { p50: 7, p90: 7, n: 3 });
  assert.deepEqual(g.total, { p50: 10, p90: 10, n: 3 });
  // Workday is late by its longest known span
  const w = sc.computeStageClock([row("workday", [0, 1, 25 * 60, 1])]).range.workday;
  assert.equal(w.n, 0);
  assert.equal(w.late, 1);
});

test("groups by Pacific day and board, with an all row", () => {
  const dec3 = T0, dec4 = T0 + 24 * 60 * MIN;
  const rows = [
    row("greenhouse", [6, 1, 1, 2], dec3),
    row("greenhouse", [8, 1, 1, 2], dec3 + MIN),
    row("ashby", [3, 1, 1, 1], dec3),
    row("workday", [0, 1, 2, 4], dec3),
    row("ashby", [2, 1, 1, 1], dec4),
  ];
  const bad = row("ashby", [2, 1, 1, 1], dec4 + MIN);
  bad.submittedMs = bad.startedMs - 60 * MIN;
  rows.push(bad);
  const out = sc.computeStageClock(rows);
  assert.deepEqual(Object.keys(out.days), ["2026-12-03", "2026-12-04"]);
  const d3 = out.days["2026-12-03"];
  assert.deepEqual(Object.keys(d3).sort(), ["all", "ashby", "greenhouse", "workday"]);
  assert.equal(d3.greenhouse.n, 2);
  assert.deepEqual(d3.greenhouse.seen, { p50: 6, p90: 6, n: 2 });
  assert.deepEqual(d3.greenhouse.total, { p50: 10, p90: 10, n: 2 });
  assert.deepEqual(d3.workday.seen, { p50: 3, p90: 3, n: 1 });
  assert.deepEqual(d3.workday.total, { p50: 10, p90: 10, n: 1 });
  assert.deepEqual(d3.workday.submitted, { p50: 4, p90: 4, n: 1 });
  assert.equal(d3.all.n, 4);
  assert.equal(d3.all.seen.n, 3); // Workday has no publish time
  assert.equal(d3.all.submitted.n, 4);
  const d4 = out.days["2026-12-04"];
  assert.equal(d4.ashby.n, 1);
  assert.equal(d4.ashby.dropped, 1);
  assert.equal(out.range.all.n, 5);
  assert.equal(out.range.all.dropped, 1);
  assert.deepEqual(sc.computeStageClock([]), { days: {}, range: {} });
});

test("values are rounded to a tenth of a minute", () => {
  const r = row("lever", [1, 1, 1, 1]);
  r.submittedMs = r.startedMs + 83 * 1000;
  assert.equal(sc.computeStageClock([r]).range.lever.submitted.p50, 1.4);
});

test("the stored doc keeps the last N days and the last 7 as one group", () => {
  const nowMs = T0;
  const rows = [];
  for (let i = 0; i < 20; i++) rows.push(row("greenhouse", [5 + i, 1, 1, 1], T0 - i * 24 * 60 * MIN - 60 * MIN));
  const doc = sc.buildStageClockDoc(rows, { days: 14, nowMs });
  const keys = Object.keys(doc.days);
  assert.equal(keys.length, 14);
  assert.equal(keys[0], "2026-11-20");
  assert.equal(keys[13], "2026-12-03");
  assert.equal(doc.last7.greenhouse.n, 7);
  assert.equal(doc.last7.all.n, 7);
  assert.deepEqual(doc.last7.greenhouse.seen, { p50: 8, p90: 10, n: 7 });
  assert.equal("dropped" in doc.last7.greenhouse, false); // left out when zero
  assert.deepEqual(sc.lastDayKeys(nowMs, 3), ["2026-12-01", "2026-12-02", "2026-12-03"]);
});

test("merging keeps the first known seen and publish times, and lets old rows go", () => {
  const first = row("greenhouse", [6, 1, 1, 2], T0, "a");
  const later = { ...first, publishedMs: first.publishedMs + 4000 * MIN, seenMs: first.seenMs + 4000 * MIN }; // rewritten since
  const gone = { ...first, publishedMs: 0, seenMs: 0 }; // job deleted since
  for (const again of [later, gone]) {
    const [m] = sc.mergeStageRows([first], [again]);
    assert.equal(m.seenMs, first.seenMs);
    assert.equal(m.publishedMs, first.publishedMs);
  }
  // stored row was read too late, a newer read is no better: still one row
  assert.equal(sc.mergeStageRows([later], [later]).length, 1);
  // a stored row with nothing known takes what a new read knows
  assert.equal(sc.mergeStageRows([gone], [first])[0].seenMs, first.seenMs);
  // a later score does not move the first one
  assert.equal(sc.mergeStageRows([first], [{ ...first, scoredMs: first.scoredMs + 50 * MIN }])[0].scoredMs, first.scoredMs);
  const old = row("ashby", [1, 1, 1, 1], T0 - 30 * 24 * 60 * MIN, "old");
  const out = sc.mergeStageRows([old, first], [row("ashby", [1, 1, 1, 1], T0 + 20 * MIN, "b")], { keepSinceMs: T0 - 24 * 60 * MIN });
  assert.deepEqual(out.map((r) => r.id), ["a", "b"]);
  assert.deepEqual(sc.unpackRows(sc.packRows(out)), out);
  assert.deepEqual(sc.unpackRows("not json"), []);
});

// A small stand-in for Firestore: enough for collectStageRows and updateStageClock.
function fakeDb(data) {
  const reads = { n: 0 }, writes = [];
  const snap = (path) => ({ id: path.split("/").pop(), exists: path in data, data: () => data[path] });
  const docRef = (path) => ({
    path,
    collection: (name) => colRef(`${path}/${name}`),
    get: async () => { reads.n++; return snap(path); },
    set: async (v) => { writes.push(path); data[path] = v; },
  });
  const colRef = (path) => ({
    doc: (id) => docRef(`${path}/${id}`),
    where: (field, op, value) => ({
      select: () => ({
        get: async () => {
          const docs = Object.keys(data).filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/"))
            .filter((k) => (op === ">=" ? data[k][field] >= value : data[k][field] === value)).map(snap);
          reads.n += docs.length;
          return { docs };
        },
      }),
    }),
  });
  return { collection: (name) => colRef(name), getAll: async (...refs) => { const r = refs.filter((x) => x.path); reads.n += r.length; return r.map((x) => snap(x.path)); }, reads, writes, data };
}

test("updateStageClock reads only what is new and keeps times that later vanish", async () => {
  const iso = (ms) => new Date(ms).toISOString();
  const ts = (ms) => ({ toMillis: () => ms });
  const u = "users/u1";
  const a = row("greenhouse", [6, 1, 1, 2], T0 - 3 * 60 * MIN);
  const data = {
    [`${u}/applications/app1`]: { jobId: "j1", source: "greenhouse", status: "submitted", startedAt: iso(a.startedMs), submittedAt: iso(a.submittedMs) },
    [`${u}/applications/app2`]: { jobId: "j2", source: "ashby", status: "failed", startedAt: iso(a.startedMs), submittedAt: iso(a.submittedMs) },
    [`${u}/jobs/j1`]: { sourceUpdatedTs: ts(a.publishedMs), fetchedAt: ts(a.seenMs + 99 * MIN), firstSeenAt: ts(a.seenMs) },
    [`${u}/jobScores/j1`]: { fit: { scoredAt: iso(a.scoredMs) } },
  };
  const db = fakeDb(data);
  const r1 = await sc.updateStageClock(db, "u1", { nowMs: T0 });
  assert.equal(r1.applications, 1);
  assert.equal(r1.reads, 1 + 2 + 2); // the kept rows, two applications in the window, one job and one score
  assert.equal(r1.reads, db.reads.n);
  assert.deepEqual(db.writes.sort(), [`${u}/syncState/stageClock`, `${u}/syncState/stageClockRows`]);
  const doc = data[`${u}/syncState/stageClock`];
  assert.deepEqual(doc.days["2026-12-03"].greenhouse.seen, { p50: 6, p90: 6, n: 1 }); // firstSeenAt, not fetchedAt
  assert.deepEqual(doc.last7.all.total, { p50: 10, p90: 10, n: 1 });
  assert.equal(doc.updatedAt.getTime(), T0);

  // An hour later: the job is gone, one more application has been submitted.
  delete data[`${u}/jobs/j1`];
  const b = row("ashby", [3, 1, 1, 1], T0 + 20 * MIN);
  data[`${u}/applications/app3`] = { jobId: "j3", source: "ashby", status: "submitted", startedAt: iso(b.startedMs), submittedAt: iso(b.submittedMs) };
  data[`${u}/jobs/j3`] = { sourceUpdatedTs: ts(b.publishedMs), fetchedAt: ts(b.seenMs) };
  data[`${u}/jobScores/j3`] = { fit: { scoredAt: iso(b.scoredMs) } };
  db.reads.n = 0;
  const r2 = await sc.updateStageClock(db, "u1", { nowMs: T0 + 60 * MIN });
  assert.equal(r2.added, 1);
  assert.equal(r2.reads, 1 + 1 + 2); // app1 is not read again
  assert.equal(r2.applications, 2);
  const d2 = data[`${u}/syncState/stageClock`].days["2026-12-03"];
  assert.deepEqual(d2.greenhouse.seen, { p50: 6, p90: 6, n: 1 }); // kept though the job is gone
  assert.deepEqual(d2.ashby.total, { p50: 6, p90: 6, n: 1 });
  assert.equal(d2.all.n, 2);
});

test("posted is the first publication, not the list date an edit moved (Glean, 2026-12-12)", () => {
  const first = Date.parse("2026-01-21T19:55:53Z"), edited = Date.parse("2026-12-12T05:00:26Z");
  assert.equal(sc.publishedOf({ firstSourceUpdatedTs: { _seconds: first / 1000, _nanoseconds: 0 }, sourceUpdatedTs: { _seconds: edited / 1000, _nanoseconds: 0 } }), first);
  assert.equal(sc.publishedOf({ sourceUpdatedTs: { _seconds: edited / 1000, _nanoseconds: 0 } }), edited);
  assert.equal(sc.publishedOf(null), 0);
  // Found, scored, opened by hand 3.5 hours later: a backlog apply, not a speed measure.
  const seenMs = edited + 1.6 * MIN, scoredMs = seenMs + 0.2 * MIN, startedMs = scoredMs + 208.7 * MIN;
  const r = sc.stageMinutes({ source: "greenhouse", publishedMs: first, seenMs, scoredMs, startedMs, submittedMs: startedMs + 0.9 * MIN });
  assert.equal(r.late, true);
});

test("bands: how many went in within each span of time, late ones apart", () => {
  const rows = [
    row("greenhouse", [1, 0.2, 0.3, 1]),          // 2.5 min
    row("greenhouse", [1, 0.2, 2, 1.8], T0 + 1),   // 5 min exactly: the second band
    row("ashby", [3, 1, 5, 3], T0 + 2),            // 12 min
    row("ashby", [10, 1, 30, 4], T0 + 3),          // 45 min
    row("greenhouse", [5, 1, 170, 4], T0 + 4),     // 3 hr
    row("greenhouse", [5, 1, 600, 4], T0 + 5),     // about 10 hr
    row("greenhouse", [5, 1, 1500, 4], T0 + 6),    // over a day: late
  ];
  const all = sc.computeStageClock(rows).range.all;
  assert.deepEqual(all.bands, [1, 2, 1, 1, 1]);
  assert.equal(all.late, 1);
  assert.equal(all.bands.reduce((a, b) => a + b, 0), all.total.n);
  assert.deepEqual(sc.computeStageClock(rows).range.ashby.bands, [0, 1, 1, 0, 0]);
});
