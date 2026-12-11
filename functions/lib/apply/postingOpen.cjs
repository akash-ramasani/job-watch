/**
 * postingOpen.cjs — queued postings that have closed, kept out of the auto-apply queue (the owner, 2026-12-11: the
 * Queue tab listed Robinhood, Allstate, Centene and LinkedIn Job Wrapping postings that were no longer open).
 *
 * The queue brings back matches from the last days that left the job lists (autoApply.cjs scoredBacklog), and a job
 * leaves the lists when it closes. Each queued posting is asked of its board:
 *   closed      -> out of the queue now, asked again an hour later;
 *   closed again an hour later -> out for good (`gone`), unless the board shows the posting updated since;
 *   open        -> stays (asked again after an hour, in case it closed meanwhile);
 *   no answer   -> stays (the runner finds out when it opens the page).
 * Kept in users/{uid}/syncState/closedPostings = { items: { [jobId]: { open?, firstClosedAt?, gone?, checkedAt,
 * updatedAt } } }: one read and at most one write per queue fetch.
 */
const ledger = require("./ledger.cjs");

const HOUR = 60 * 60 * 1000;
const KEEP_MS = 7 * 24 * HOUR; // entries older than this are dropped from the document
const MAX_CHECKS = 60; // postings asked per queue fetch (the front of the queue first)
const PARALLEL = 8;
const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", accept: "application/json" };

async function get(url, fetchFn, ms = 8000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetchFn(url, { headers: UA, signal: ac.signal });
    const text = await r.text().catch(() => "");
    return { status: r.status, ok: r.ok, text };
  } catch { return null; } finally { clearTimeout(t); }
}

/**
 * Is the posting open? true / false / null (could not tell). `boards` caches an Ashby board's list within one call.
 * Workday answers a closed posting with 403 "S22" (an open one with 200, 2026-12-11), others with 404.
 */
async function isOpen(item, { fetch: fetchFn = globalThis.fetch, boards = new Map() } = {}) {
  const url = String(item.applyUrl || "");
  const k = ledger.formKeyFromUrl(url);
  const source = String(item.source || k?.source || "").toLowerCase();
  const gone = (r) => r && (r.status === 404 || r.status === 410);
  if (source === "greenhouse" && k?.org && /^\d+$/.test(k.postingId || "")) {
    const r = await get(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(k.org)}/jobs/${k.postingId}`, fetchFn);
    return gone(r) ? false : r?.ok ? true : null;
  }
  if ((source === "ashby" || source === "ashbyhq") && k?.org && k.postingId) {
    if (!boards.has(k.org)) boards.set(k.org, get(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(k.org)}`, fetchFn).then((r) => {
      if (!r?.ok) return null;
      try { return new Set((JSON.parse(r.text).jobs || []).map((j) => String(j.id).toLowerCase())); } catch { return null; }
    }));
    const ids = await boards.get(k.org);
    return ids ? ids.has(String(k.postingId).toLowerCase()) : null;
  }
  if (source === "lever" && k?.org && k.postingId) {
    const r = await get(`https://api.lever.co/v0/postings/${encodeURIComponent(k.org)}/${k.postingId}`, fetchFn);
    return gone(r) ? false : r?.ok ? true : null;
  }
  if (source === "rippling") {
    const m = url.match(/ats\.rippling\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)\/jobs\/([0-9a-f-]{36})/i);
    if (!m) return null;
    const r = await get(`https://api.rippling.com/platform/api/ats/v1/board/${encodeURIComponent(m[1])}/jobs/${m[2]}`, fetchFn);
    return gone(r) ? false : r?.ok ? true : null;
  }
  if (source === "workday") {
    const m = url.match(/^https:\/\/([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)\/(?:job|details)\/(.+?)(?:\/apply(?:\/[^?#]*)?)?\/?(?:[?#].*)?$/i);
    if (!m) return null;
    const r = await get(`https://${m[1]}.${m[2]}.myworkdayjobs.com/wday/cxs/${m[1]}/${m[3]}/job/${m[4]}`, fetchFn);
    if (gone(r) || (r && r.status === 403 && /"errorCode"\s*:\s*"S22"/.test(r.text))) return false;
    return r?.ok ? true : null;
  }
  if (source === "oracle") {
    // Oracle Recruiting Cloud's own job-details API (the one its career pages use): one item while the posting is
    // open, none once it is closed (Vanderbilt 10008923, 2026-12-11). A site that answers with something else
    // (JPMorgan's "Unplanned Outage" page) is not known either way.
    const m = url.match(/^https:\/\/([a-z0-9.-]+\.oraclecloud\.com)\/hcmUI\/CandidateExperience\/[^/?#]+\/sites\/([^/?#]+)\/job\/(\d+)/i);
    if (!m) return null;
    const r = await get(`https://${m[1]}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${m[3]}%22,siteNumber=${encodeURIComponent(m[2])}`, fetchFn);
    if (!r?.ok) return null;
    try { const items = JSON.parse(r.text).items; return Array.isArray(items) ? items.length > 0 : null; } catch { return null; }
  }
  return null; // others: the runner finds out on the page
}

/**
 * The queue without its closed postings. `queue` keeps its order (and its non-enumerable `stats`, given back on
 * the result with `stats.closed`).
 */
async function withoutClosed(db, uid, queue, { nowMs = Date.now(), fetch: fetchFn = globalThis.fetch } = {}) {
  const ref = db.collection("users").doc(uid).collection("syncState").doc("closedPostings");
  const snap = await ref.get().catch(() => null);
  const items = { ...((snap && snap.exists && snap.data()?.items) || {}) };
  const due = [];
  for (const j of queue) {
    const s = items[j.jobId];
    const updated = Number(j.updatedAt) || 0;
    if (!s) { due.push(j); continue; }
    // Closed for good, unless the board shows the posting updated since.
    if (s.gone) { if (updated > (Number(s.updatedAt) || 0)) due.push(j); continue; }
    if (nowMs - (Number(s.checkedAt) || 0) >= HOUR) due.push(j);
  }
  const checks = due.slice(0, MAX_CHECKS);
  const boards = new Map();
  let changed = false;
  for (let i = 0; i < checks.length; i += PARALLEL) {
    await Promise.all(checks.slice(i, i + PARALLEL).map(async (j) => {
      const open = await isOpen(j, { fetch: fetchFn, boards }).catch(() => null);
      if (open === null) return;
      const prev = items[j.jobId] || {};
      const updatedAt = Number(j.updatedAt) || 0;
      if (open) items[j.jobId] = { open: true, checkedAt: nowMs, updatedAt };
      else if (prev.firstClosedAt && !prev.gone && nowMs - Number(prev.firstClosedAt) >= HOUR) items[j.jobId] = { gone: true, firstClosedAt: prev.firstClosedAt, checkedAt: nowMs, updatedAt };
      else items[j.jobId] = { firstClosedAt: prev.gone ? nowMs : (prev.firstClosedAt || nowMs), checkedAt: nowMs, updatedAt };
      changed = true;
    }));
  }
  for (const [id, s] of Object.entries(items)) if (nowMs - (Number(s.checkedAt) || 0) > KEEP_MS) { delete items[id]; changed = true; }
  if (changed) await ref.set({ items, at: new Date(nowMs).toISOString() }).catch(() => {});
  const closed = (j) => { const s = items[j.jobId]; return !!s && (s.gone || !!s.firstClosedAt) && !s.open; };
  const out = queue.filter((j) => !closed(j));
  const stats = { ...(queue.stats || {}), closed: { checked: checks.length, waiting: queue.filter((j) => { const s = items[j.jobId]; return s && !s.gone && s.firstClosedAt && !s.open; }).length, gone: queue.filter((j) => items[j.jobId]?.gone).length } };
  Object.defineProperty(out, "stats", { value: stats, enumerable: false });
  return out;
}

module.exports = { isOpen, withoutClosed, HOUR };
