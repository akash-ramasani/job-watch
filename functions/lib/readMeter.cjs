/**
 * readMeter.cjs — which line of the server's code reads how many documents.
 *
 * Firestore bills and limits by documents read, and Cloud Monitoring gives only the total (2026-12-11: 4.0 million
 * in a day against a limit of 1.5 million, and nothing said which function did it). This counts, in each function
 * instance, the documents every read returns, by the line of our code that asked, and logs the sums about once a
 * minute as one structured line ({ message: "readMeter", readMeter: { service, lookups, queryDocs, sites } }).
 * scripts/read-report.mjs adds the lines up.
 *
 * What is counted: getAll and doc.get (a lookup per document asked for), query.get and collection.get (a read per
 * document returned, one for an empty result), the same inside transactions, and count() queries (one). Listeners
 * and streams are not used by the server. The window is logged when the next read comes a minute or more after it
 * began, so an instance that is stopped loses at most its last minute.
 */
const WINDOW_MS = 60 * 1000;
const win = { at: 0, lookups: 0, queryDocs: 0, calls: 0, sites: new Map() };

/** "index.js:1699" for the nearest frame of our own code in a stack, "?" when there is none. */
function siteOf(stack) {
  for (const line of String(stack || "").split("\n").slice(1)) {
    if (/node_modules|readMeter\.cjs|node:internal|\(node:/.test(line)) continue;
    const m = line.match(/([^/\\( ]+\.(?:cjs|mjs|js)):(\d+)(?::\d+)?\)?$/);
    if (m) return `${m[1]}:${m[2]}`;
  }
  return "?";
}

function flush(now = Date.now(), log = console.log) {
  if (!win.calls) { win.at = now; return null; }
  const sites = [...win.sites.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([site, docs]) => ({ site, docs }));
  const line = { severity: "INFO", message: "readMeter", readMeter: { service: process.env.K_SERVICE || "local", ms: now - win.at, lookups: win.lookups, queryDocs: win.queryDocs, calls: win.calls, sites } };
  log(JSON.stringify(line));
  win.at = now; win.lookups = 0; win.queryDocs = 0; win.calls = 0; win.sites = new Map();
  return line;
}

/** One read call: `docs` documents of `kind` ("lookup" | "query"), asked for at `stack`. */
function add(kind, docs, stack, now = Date.now()) {
  if (!win.at) win.at = now;
  if (now - win.at >= WINDOW_MS) flush(now);
  const n = Math.max(1, Number(docs) || 0);
  if (kind === "lookup") win.lookups += n; else win.queryDocs += n;
  win.calls += 1;
  const site = siteOf(stack);
  win.sites.set(site, (win.sites.get(site) || 0) + n);
}

let installed = false;
/** Wraps the Firestore client's read methods, once. Never throws: a failure leaves the client as it was. */
function install() {
  if (installed) return true;
  try {
    const fs = require("@google-cloud/firestore");
    const wrap = (proto, name, measure) => {
      const orig = proto && proto[name];
      if (typeof orig !== "function") return;
      proto[name] = function (...args) {
        const stack = new Error().stack;
        const out = orig.apply(this, args);
        if (out && typeof out.then === "function") out.then((res) => { try { measure(res, args, stack); } catch { /* counting never breaks a read */ } }, () => {});
        return out;
      };
    };
    const refs = (args) => args.filter((a) => a && typeof a === "object" && typeof a.path === "string").length;
    // doc.get() goes through getAll inside the client, so it is counted there (and not twice).
    wrap(fs.Firestore.prototype, "getAll", (res, args, stack) => add("lookup", Array.isArray(res) ? res.length : refs(args), stack));
    wrap(fs.Query.prototype, "get", (res, _a, stack) => add("query", res && typeof res.size === "number" ? res.size : 1, stack));
    if (fs.AggregateQuery) wrap(fs.AggregateQuery.prototype, "get", (_r, _a, stack) => add("query", 1, stack));
    wrap(fs.Transaction.prototype, "getAll", (res, args, stack) => add("lookup", Array.isArray(res) ? res.length : refs(args), stack));
    wrap(fs.Transaction.prototype, "get", (res, _a, stack) => (res && typeof res.size === "number" ? add("query", res.size, stack) : add("lookup", 1, stack)));
    installed = true;
  } catch (e) {
    console.warn(`readMeter: not installed (${e && e.message})`);
  }
  return installed;
}

module.exports = { install, add, flush, siteOf, WINDOW_MS, _win: win };
