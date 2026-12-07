// Downloads every posting from every tracked Greenhouse, Ashby and Lever board
// (public JSON APIs) into gzipped JSON lines. Polite: a few requests at a
// time, a pause between them, and it stops for a host that says 429.
import fs from "node:fs"; import zlib from "node:zlib";
const feeds = JSON.parse(fs.readFileSync("feeds.json", "utf8"));
const UA = { "User-Agent": "jd-structure-research/1.0", Accept: "application/json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOSTS = {
  greenhouse: { conc: 3, gap: 350, key: (u) => /boards\/([^/?#]+)/.exec(u)?.[1] || /greenhouse\.io\/(?:embed\/job_board\?for=)?([^/?#&]+)/.exec(u)?.[1],
    url: (k) => `https://boards-api.greenhouse.io/v1/boards/${k}/jobs?content=true&pay_transparency=true`,
    jobs: (d) => (d.jobs || []).map((j) => ({ id: j.id, t: j.title, h: j.content, loc: j.location?.name, dep: (j.departments || []).map((x) => x.name), pay: j.pay_input_ranges, up: j.updated_at })) },
  ashby: { conc: 4, gap: 250, key: (u) => /job-board\/([^/?#]+)/.exec(u)?.[1] || /ashbyhq\.com\/([^/?#]+)/.exec(u)?.[1],
    url: (k) => `https://api.ashbyhq.com/posting-api/job-board/${k}?includeCompensation=true`,
    jobs: (d) => (d.jobs || []).map((j) => ({ id: j.id, t: j.title, h: j.descriptionHtml, loc: j.location, dep: [j.department, j.team].filter(Boolean), pay: j.compensation, up: j.publishedAt })) },
  lever: { conc: 2, gap: 400, key: (u) => /lever\.co\/(?:v0\/postings\/)?([^/?#]+)/.exec(u)?.[1],
    url: (k) => `https://api.lever.co/v0/postings/${k}?mode=json`,
    jobs: (d) => (Array.isArray(d) ? d : []).map((j) => ({ id: j.id, t: j.text, h: j.description, lists: j.lists, add: j.additional, opening: j.opening, loc: j.categories?.location, dep: [j.categories?.department, j.categories?.team].filter(Boolean), pay: j.salaryRange || j.salaryDescription ? { range: j.salaryRange, desc: j.salaryDescription } : undefined, up: j.createdAt })) },
};
const hostOf = (s) => (s.includes("greenhouse") ? "greenhouse" : s.startsWith("ashby") ? "ashby" : s === "lever" ? "lever" : null);
const stats = {};
await Promise.all(Object.entries(HOSTS).map(async ([host, cfg]) => {
  const list = [...new Map(feeds.filter((f) => hostOf(f.src) === host).map((f) => [cfg.key(f.url), f]).filter(([k]) => k)).entries()];
  const gz = zlib.createGzip({ level: 6 }); const out = fs.createWriteStream(`corpus-${host}.jsonl.gz`); gz.pipe(out);
  const st = (stats[host] = { boards: list.length, ok: 0, fail: 0, r429: 0, jobs: 0, bytes: 0 });
  let i = 0, rest = 0;
  await Promise.all(Array.from({ length: cfg.conc }, async () => {
    while (i < list.length) {
      const [key, feed] = list[i++];
      if (Date.now() < rest) await sleep(rest - Date.now());
      try {
        const ctl = AbortSignal.timeout(45000);
        const r = await fetch(cfg.url(key), { headers: UA, signal: ctl });
        if (r.status === 429) { st.r429++; rest = Date.now() + 5 * 60 * 1000; i--; list.push(list.splice(i, 1)[0]); if (st.r429 > 6) break; continue; }
        if (!r.ok) { st.fail++; continue; }
        const text = await r.text(); st.bytes += text.length;
        for (const j of cfg.jobs(JSON.parse(text))) { st.jobs++; gz.write(JSON.stringify({ b: key, c: feed.company, ...j }) + "\n"); }
        st.ok++;
      } catch { st.fail++; }
      if ((st.ok + st.fail) % 200 === 0) fs.writeFileSync("progress.json", JSON.stringify(stats));
      await sleep(cfg.gap);
    }
  }));
  await new Promise((res) => { out.on("finish", res); gz.end(); });
}));
fs.writeFileSync("progress.json", JSON.stringify({ ...stats, done: true }));
console.log(JSON.stringify(stats));
