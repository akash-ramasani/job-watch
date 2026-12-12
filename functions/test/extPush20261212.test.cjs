const test = require("node:test");
const assert = require("node:assert/strict");
const ep = require("../lib/extPush.cjs");

const sub = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/abc${n}`, keys: { p256dh: `BK${n}`, auth: `au${n}` } });

test("only a real subscription is kept", () => {
  assert.deepEqual(ep.cleanSubscription({ ...sub(1), expirationTime: null, extra: "x" }), sub(1));
  assert.equal(ep.cleanSubscription({ endpoint: "http://insecure", keys: { p256dh: "a", auth: "b" } }), null);
  assert.equal(ep.cleanSubscription({ endpoint: "https://x" }), null);
  assert.equal(ep.cleanSubscription(null), null);
});

test("one entry per endpoint, newest first, a few at most", () => {
  let list = [];
  for (let i = 1; i <= 6; i++) list = ep.withSubscription(list, sub(i), i);
  assert.equal(list.length, ep.MAX_SUBS);
  assert.equal(list[0].endpoint, sub(6).endpoint);
  list = ep.withSubscription(list, sub(4), 99);
  assert.equal(list.filter((s) => s.endpoint === sub(4).endpoint).length, 1);
  assert.equal(list[0].at, 99);
});

function fakeDb(subs) {
  const state = { subs, writes: [] };
  const ref = { get: async () => ({ data: () => ({ subs: state.subs }) }), set: async (v) => { state.writes.push(v); state.subs = v.subs; } };
  const db = { collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ref }) }) }) };
  return { db, state };
}

test("sends to every subscription and drops the ones the push service says are gone", async () => {
  const { db, state } = fakeDb([sub(1), sub(2), sub(3)]);
  const calls = [];
  const webpush = { sendNotification: async (s, body, opts) => { calls.push({ s, body: JSON.parse(body), opts }); if (s.endpoint.endsWith("2")) { const e = new Error("gone"); e.statusCode = 410; throw e; } } };
  const r = await ep.pushToExtension("u1", { type: "apply", n: 3 }, { db, privateKey: "k", webpush });
  assert.deepEqual([r.sent, r.dropped], [2, 1]);
  assert.equal(calls[0].body.type, "apply");
  assert.equal(calls[0].opts.vapidDetails.publicKey, ep.PUBLIC_KEY);
  assert.equal(calls[0].opts.vapidDetails.privateKey, "k");
  assert.deepEqual(state.subs.map((s) => s.endpoint), [sub(1).endpoint, sub(3).endpoint]);
});

test("no key or no subscription: nothing sent, nothing thrown", async () => {
  const { db } = fakeDb([]);
  const webpush = { sendNotification: async () => { throw new Error("must not be called"); } };
  assert.deepEqual(await ep.pushToExtension("u1", { type: "apply" }, { db, privateKey: "k", webpush }), { sent: 0, dropped: 0 });
  assert.deepEqual(await ep.pushToExtension("u1", { type: "apply" }, { db: fakeDb([sub(1)]).db, privateKey: "", webpush }), { sent: 0, dropped: 0 });
});

test("a failure other than gone keeps the subscription", async () => {
  const { db, state } = fakeDb([sub(1)]);
  const webpush = { sendNotification: async () => { const e = new Error("busy"); e.statusCode = 503; throw e; } };
  const r = await ep.pushToExtension("u1", { type: "apply" }, { db, privateKey: "k", webpush });
  assert.deepEqual([r.sent, r.dropped], [0, 0]);
  assert.equal(state.writes.length, 0);
});
