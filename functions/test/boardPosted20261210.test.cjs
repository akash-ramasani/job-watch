// "Job posted" for applications whose job JobWatch does not hold (opened from LinkedIn, or an expired saved copy):
// asked of the board. 2026-12-10: 3,183 submitted applications showed none.
const test = require("node:test");
const assert = require("node:assert/strict");
const { postedFromBoard } = require("../lib/apply/boardPosted.cjs");

const fake = (routes) => async (url) => {
  const hit = Object.entries(routes).find(([k]) => url.startsWith(k));
  if (!hit) return { ok: false, status: 404, json: async () => null };
  return { ok: true, status: 200, json: async () => hit[1] };
};

test("each board's own posting date", async () => {
  const f = fake({
    "https://boards-api.greenhouse.io/v1/boards/acme/jobs/123": { first_published: "2026-12-01T10:00:00-05:00", updated_at: "2026-12-09T00:00:00Z" },
    "https://api.ashbyhq.com/posting-api/job-board/stelloagents": { jobs: [{ id: "22b6949e-1b63-447e-919c-72f64bc6f48e", publishedAt: "2026-10-05T21:55:18.252+00:00" }] },
    "https://api.lever.co/v0/postings/acme/0f0e0d0c-0000-4000-8000-000000000001": { createdAt: 1796000000000 },
    "https://adobe.wd5.myworkdayjobs.com/wday/cxs/adobe/external_experienced/job/San-Jose/Engineer_R1": { jobPostingInfo: { startDate: "2026-12-08" } },
  });
  assert.deepEqual(await postedFromBoard({ source: "greenhouse", org: "acme", postingId: "123" }, { fetch: f }), { postedAt: "2026-12-01T15:00:00.000Z" });
  assert.deepEqual(await postedFromBoard({ source: "ashby", org: "stelloagents", postingId: "22b6949e-1b63-447e-919c-72f64bc6f48e" }, { fetch: f }), { postedAt: "2026-10-05T21:55:18.252Z" });
  assert.deepEqual(await postedFromBoard({ source: "lever", org: "acme", postingId: "0f0e0d0c-0000-4000-8000-000000000001" }, { fetch: f }), { postedAt: new Date(1796000000000).toISOString() });
  assert.deepEqual(await postedFromBoard({ source: "workday", jobUrl: "https://adobe.wd5.myworkdayjobs.com/external_experienced/job/San-Jose/Engineer_R1/apply/applyManually" }, { fetch: f }), { postedAt: "2026-12-08T00:00:00.000Z", postedDayOnly: true });
});

test("a closed posting, or a record without a posting, has no date", async () => {
  const f = fake({});
  assert.equal(await postedFromBoard({ source: "greenhouse", org: "acme", postingId: "999" }, { fetch: f }), null);
  assert.equal(await postedFromBoard({ source: "ashby", org: "", postingId: "" }, { fetch: f }), null);
});
