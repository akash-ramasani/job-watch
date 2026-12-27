"use strict";
// Avature's "folder" layout (Bain, careers.bain.com, 2026-12-27): article--result rows, folderOffset paging (10 a page),
// FolderDetail pages whose fields are article__content__view__field and whose text is "Description & Requirements".
const test = require("node:test");
const assert = require("node:assert/strict");
const boards = require("../lib/boards.cjs");

const h = { looksUS: (s) => /boston|new york|chicago|dallas|atlanta|san francisco|, (ma|ny|il|tx|ca)\b/i.test(s), recentEnough: () => true };

const row = (id, title, place) => `<article class="article article--result"><div class="article__header"><div class="article__header__text">
  <h3 class="article__header__text__title article__header__text__title--4"><a href="https://careers.bain.com/jobs/FolderDetail/x-y/${id}">
  ${title}</a></h3><div class="article__header__text__subtitle"><span>${place}</span></div></div></div></article>`;
const LIST = `<div>228 results</div>${row(111321, "Director, AI Engineer &amp; Tech Lead", "Boston, Chicago, London")}${row(113231, "Associate (m/f/d)", "Warsaw")}`;
const DETAIL = `<h1>Director, AI Engineer</h1>
<article class="article article--details "><div class="article__header"><div class="article__header__text"><h3 class="article__header__text__title article__header__text__title--6">General Information</h3></div></div>
<div class="article__content"><div class="article__content__view">
<div class="article__content__view__field form__item--odd"><div class="article__content__view__field__label">Job ID</div><div class="article__content__view__field__value">111321</div></div>
<div class="article__content__view__field form__item--even"><div class="article__content__view__field__label">Employment Type</div><div class="article__content__view__field__value">Permanent Full-Time</div></div>
<div class="article__content__view__field form__item--odd"><div class="article__content__view__field__label">Location(s)</div><div class="article__content__view__field__value">Boston, Chicago, London</div></div>
</div></div></article>
<article class="article article--details "><div class="article__header"><div class="article__header__text"><h3 class="article__header__text__title article__header__text__title--6">Description &amp; Requirements</h3></div></div>
<div class="article__content"><div class="article__content__view"><div class="article__content__view__field "><div class="article__content__view__field__value"><p>Build AI systems for clients.</p></div></div></div></div></article>
<script type="application/ld+json">{"@context":"https://schema.org/","@type":"JobPosting","title":"Director, AI Engineer","datePosted":"2026-10-21"}</script>`;

test("a company's own Avature host keeps its /SearchJobs path, so the saved feed URL is claimed again", () => {
  const p = boards.parse("avature", "https://careers.bain.com/jobs/SearchJobs/");
  assert.equal(p.careerUrl, "https://careers.bain.com/jobs/SearchJobs/");
  assert.ok(boards.parse("avature", p.careerUrl));
  assert.equal(boards.parse("avature", "https://colorado.avature.net/jobs").careerUrl, "https://colorado.avature.net/jobs");
});

test("folder rows, the page size from the first page, and the folder detail (place, type, posted day, description)", async () => {
  const realFetch = global.fetch;
  const asked = [];
  global.fetch = async (url) => {
    asked.push(String(url));
    const body = /FolderDetail/.test(url) ? DETAIL : LIST;
    return { ok: true, status: 200, text: async () => body, json: async () => ({}) };
  };
  try {
    const parsed = boards.parse("avature", "https://careers.bain.com/jobs/SearchJobs/");
    const a = boards.adapter("avature", parsed, h);
    const page = await a.fetchPage(0);
    assert.match(asked[0], /folderRecordsPerPage=50&folderOffset=0/);
    assert.equal(page.total, 228);
    assert.deepEqual(page.rows.map((r) => [r.id, r.looksUS, r.raw.title]), [["111321", true, "Director, AI Engineer & Tech Lead"], ["113231", false, "Associate (m/f/d)"]]);
    assert.equal(a.pageSize, 2);
    const detail = await a.fetchDetail(page.rows[0]);
    assert.equal(detail.postedDay, "2026-10-21");
    assert.match(detail.html, /Description & Requirements[\s\S]*Build AI systems/);
    assert.doesNotMatch(detail.html, /General Information/);
    const n = boards.normalize("avature", parsed, { id: "111321", list: page.rows[0].raw, detail }, h);
    assert.equal(n.jobUrl, "https://careers.bain.com/jobs/FolderDetail/x-y/111321");
    assert.equal(n.us, true);
    assert.equal(n.meta["Employment Type"], "Permanent Full-Time");
  } finally { global.fetch = realFetch; }
});
