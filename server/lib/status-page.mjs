// The status page a browser gets at /health (programs get JSON: see api.mjs). It is drawn with the website's own
// system (src/index.css, src/components/kit/tokens.ts): the warm page colour, near-black ink, 10% hairlines, square
// corners, no shadows, Instrument Sans in regular and medium, JetBrains Mono for labels and values, tags as square
// hairline boxes, 120 / 200 / 280 ms ease-out motion. One HTML document, no framework: the server writes the first
// state into it, and a small script asks /health?format=json every 10 seconds and rewrites the same elements.
//
// Since the switch (2026-12-28) this is JobWatch's backend: the page also says when the job boards were last read.

const SITE = "https://jobwatch.akashramasani.com";
const REPO = "https://github.com/akash-ramasani/job-watch";
export const REFRESH_MS = 10000;
export const WORKER_STALE_S = 150; // two missed one-minute heartbeats and a margin
export const SYNC_STALE_S = 600; // the boards are read every minute; ten minutes without a run is a fault

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** "42 s", "11 min", "3 h 05 min", "2 d 4 h" */
export function span(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`;
  return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`;
}

/**
 * What the page says, from the JSON state. The same function runs in the browser on every refresh (it is written
 * into the page by toString), so it uses nothing from this module but `span`.
 * @returns {{ tone: "positive"|"negative"|"neutral", tag: string, heading: string, rows: Record<string, { value: string, tag: string, tone: string }> }}
 */
export function describe(state, span, workerStaleS, syncStaleS = 600) {
  const ok = (good, yes = "Working", no = "Down") => ({ tag: good ? yes : no, tone: good ? "positive" : "negative" });
  if (!state) {
    const gone = { value: "no answer", tag: "Unknown", tone: "neutral" };
    return { tone: "negative", tag: "Unreachable", heading: "The API is not answering", rows: { api: { value: "no answer", tag: "Down", tone: "negative" }, database: gone, worker: gone, boards: gone, tasks: gone, sockets: gone } };
  }
  const db = state.database || {}, w = state.worker || {}, t = state.tasks || {}, sy = state.sync || {};
  // The boards: read every minute once the schedules are on. "standby" is a server that is not the live one.
  const syncOn = sy.on !== false;
  const syncFresh = sy.lastRunSeconds != null && sy.lastRunSeconds < syncStaleS;
  const added = Number(sy.jobsWritten || 0);
  const apiUp = !state.draining;
  const workerUp = w.lastSeenSeconds != null && w.lastSeenSeconds < workerStaleS;
  const waiting = Number(t.oldestWaitingSeconds || 0);
  const rows = {
    api: { value: state.draining ? "restarting" : `up ${span(state.uptimeSeconds)}`, ...ok(apiUp, "Working", "Restarting") },
    database: { value: db.ok ? `${db.ms} ms` : "no answer", ...ok(!!db.ok) },
    worker: { value: w.lastSeenSeconds == null ? "never seen" : `seen ${span(w.lastSeenSeconds)} ago`, ...ok(workerUp, "Working", "Silent") },
    boards: !syncOn ? { value: "not reading (standby)", tag: "Standby", tone: "neutral" }
      : { value: sy.lastRunSeconds == null ? "no run yet" : `read ${span(sy.lastRunSeconds)} ago${added ? `, ${added} new job${added === 1 ? "" : "s"}` : ""}`, ...ok(syncFresh, "Working", "Behind") },
    tasks: { value: waiting >= 1 ? `oldest has waited ${span(waiting)}` : "none waiting", ...ok(waiting < 30, "Working", "Behind") },
    sockets: { value: String(state.sockets ?? 0), tag: "Open", tone: "neutral" },
  };
  if (!db.ok) return { tone: "negative", tag: "Outage", heading: "The database is not answering", rows };
  if (!workerUp) return { tone: "negative", tag: "Degraded", heading: "The worker has gone quiet", rows };
  if (syncOn && !syncFresh) return { tone: "negative", tag: "Degraded", heading: "The job boards have not been read lately", rows };
  if (waiting >= 30) return { tone: "negative", tag: "Degraded", heading: "Background work is behind", rows };
  if (state.draining) return { tone: "neutral", tag: "Restarting", heading: "A new version is starting", rows };
  return { tone: "positive", tag: "Operational", heading: "All systems working", rows };
}

const SERVICES = [
  ["api", "API", "Answers the website and the extension."],
  ["database", "Database", "PostgreSQL. The time one round trip takes."],
  ["worker", "Worker", "Reads the job boards, scores new jobs, runs the sweeps. Reports once a minute."],
  ["boards", "Job boards", "Every board is read on its turn, a run a minute. The last run."],
  ["tasks", "Background tasks", "Scoring and other work waiting for the worker."],
  ["sockets", "Live connections", "Open WebSockets from the website and the extension."],
];

const CSS = `
@font-face{font-family:"Instrument Sans";src:url("/assets/instrument-sans.woff2") format("woff2");font-weight:400 700;font-display:swap}
@font-face{font-family:"JetBrains Mono";src:url("/assets/jetbrains-mono.woff2") format("woff2");font-weight:100 800;font-display:swap}
:root{color-scheme:light;
  --page:#fafaf9;--ink:#080503;--muted:#5e534a;
  --page:lab(98.2705% -.00652671 .761843);--ink:lab(1.55178% .640653 1.00339);--muted:lab(36.1551% 3.53254 6.77581);
  --line:color-mix(in srgb,var(--ink) 10%,transparent);--line-strong:color-mix(in srgb,var(--ink) 20%,transparent);
  --tint:color-mix(in srgb,var(--ink) 2%,transparent);
  --good:oklch(50.8% .118 165.612);--good-line:color-mix(in srgb,oklch(59.6% .145 163.225) 25%,transparent);--good-dot:oklch(59.6% .145 163.225);
  --bad:oklch(50.5% .213 27.518);--bad-line:color-mix(in srgb,oklch(57.7% .245 27.325) 25%,transparent);--bad-dot:oklch(57.7% .245 27.325);
  --sans:"Instrument Sans",ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,sans-serif;
  --mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
  --ease-out:cubic-bezier(.33,1,.68,1)}
*,*::before,*::after{box-sizing:border-box}
*{scrollbar-width:none}*::-webkit-scrollbar{width:0;height:0}
html,body{margin:0;min-height:100%}
body{background:var(--page);color:var(--ink);font-family:var(--sans);font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
::selection{background:var(--ink);color:var(--page)}
a{color:inherit;text-decoration:none}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.frame{max-width:1400px;margin:0 auto;padding:0 24px}
header .frame{display:flex;align-items:center;justify-content:space-between;height:80px}
.brand{display:flex;align-items:flex-start;gap:8px}
.brand b{font-weight:400;font-size:24px;line-height:32px;letter-spacing:-.025em}
.brand i{font-style:normal;font-family:var(--mono);font-size:12px;line-height:16px;color:var(--muted);margin-top:4px}
.nav{position:relative;font-size:14px;line-height:20px;color:color-mix(in srgb,var(--ink) 70%,transparent);transition:color 120ms var(--ease-out)}
.nav::after{content:"";position:absolute;left:0;right:0;bottom:-4px;height:1px;background:var(--ink);transform:scaleX(0);transform-origin:left;transition:transform 200ms var(--ease-out)}
.nav:hover,.nav:focus-visible{color:var(--ink)}.nav:hover::after,.nav:focus-visible::after{transform:scaleX(1)}
main{padding:24px 0 96px;animation:page-in 280ms var(--ease-out) both}
.title{display:flex;flex-direction:column;gap:16px;padding:12px 0}
h1{margin:0;font-weight:400;font-size:36px;line-height:40px;letter-spacing:-.025em}
.sub{margin:12px 0 0;color:var(--muted);font-size:16px;line-height:24px}
.grid{display:grid;gap:24px;margin-top:48px}
.card{border:1px solid var(--line);background:var(--page);transition:border-color 120ms var(--ease-out)}
.card:hover{border-color:var(--line-strong)}
.card>.head{padding:20px 24px;border-bottom:1px solid var(--line)}
h2{margin:0;font-weight:500;font-size:18px;line-height:28px}
.head p{margin:4px 0 0;color:var(--muted);font-size:14px;line-height:20px}
.row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 24px;border-top:1px solid var(--line)}
.head+.row{border-top:0}
.row h3{margin:0;font-weight:500;font-size:16px;line-height:24px}
.row p{margin:2px 0 0;color:var(--muted);font-size:14px;line-height:20px}
.row .right{display:flex;align-items:center;gap:16px;flex-shrink:0}
.val,.dd{font-family:var(--mono);font-size:14px;line-height:20px;font-variant-numeric:tabular-nums}
.val{color:var(--muted);text-align:right}
.tag{display:inline-flex;align-items:center;gap:8px;padding:2px 8px;border:1px solid var(--line);font-family:var(--mono);font-size:12px;line-height:16px;white-space:nowrap;min-width:5.75rem;justify-content:center;transition:color 200ms var(--ease-out),border-color 200ms var(--ease-out)}
.tag[data-tone=positive]{color:var(--good);border-color:var(--good-line)}
.tag[data-tone=negative]{color:var(--bad);border-color:var(--bad-line)}
.tag.big{font-size:12px;letter-spacing:.1em;text-transform:uppercase;padding:6px 12px;min-width:0}
.dot{position:relative;width:8px;height:8px;border-radius:9999px;background:var(--muted);flex-shrink:0}
.dot::after{content:"";position:absolute;inset:0;border-radius:9999px;background:inherit;animation:presence-pulse 2s cubic-bezier(.16,1,.3,1) infinite}
[data-tone=positive] .dot{background:var(--good-dot)}[data-tone=negative] .dot{background:var(--bad-dot)}
[data-tone=neutral] .dot::after{animation:none}
dl{margin:0}
.pair{display:flex;align-items:baseline;justify-content:space-between;gap:16px;padding:14px 24px;border-top:1px solid var(--line)}
.pair:first-child{border-top:0}
dt{font-family:var(--mono);font-size:12px;line-height:16px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
dd{margin:0;text-align:right}
dd a{border-bottom:1px solid var(--line-strong);transition:border-color 120ms var(--ease-out)}dd a:hover{border-color:var(--ink)}
.foot{padding:16px 24px;border-top:1px solid var(--line);background:var(--tint);color:var(--muted);font-size:14px;line-height:20px}
.note{margin:48px 0 0;display:flex;flex-direction:column;gap:8px;color:var(--muted);font-size:14px;line-height:20px;max-width:64ch}
.eyebrow{font-family:var(--mono);font-size:12px;line-height:16px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
.note a,.foot a{color:var(--ink);border-bottom:1px solid var(--line-strong)}
.foot a{white-space:nowrap}
@keyframes page-in{from{opacity:0;transform:translateY(10px)}}
@keyframes presence-pulse{0%{transform:scale(1);opacity:.55}100%{transform:scale(1.9);opacity:0}}
@media (min-width:768px){.title{flex-direction:row;align-items:flex-start;justify-content:space-between;gap:24px}.title .state{display:flex;align-items:center;min-height:40px}}
@media (min-width:1024px){.frame{padding:0 32px}h1{font-size:48px;line-height:48px}.grid{grid-template-columns:minmax(0,2fr) minmax(0,1fr);align-items:start}.title .state{min-height:48px}}
@media (max-width:639px){.row{flex-direction:column;align-items:flex-start;gap:12px}.row .right{width:100%;justify-content:space-between}.val{text-align:left}}
@media (prefers-reduced-motion:reduce){main{animation:fade-in 200ms var(--ease-out) both}.dot::after{animation:none}*{transition-duration:0s!important}}
@keyframes fade-in{from{opacity:0}}
`;

// Runs in the browser. `describe` and `span` are the functions above, written into the page as they are.
function client(describe, span, REFRESH_MS, WORKER_STALE_S, SYNC_STALE_S) {
  const $ = (id) => document.getElementById(id);
  let checkedAt = Date.now();
  const paint = (state) => {
    const d = describe(state, span, WORKER_STALE_S, SYNC_STALE_S);
    $("heading").textContent = d.heading;
    $("state").dataset.tone = d.tone;
    $("state-text").textContent = d.tag;
    document.title = `${d.heading} · JobWatch status`;
    for (const [k, r] of Object.entries(d.rows)) {
      $(`v-${k}`).textContent = r.value;
      const tag = $(`t-${k}`);
      tag.textContent = r.tag;
      tag.dataset.tone = r.tone;
    }
    if (state) {
      const v = String(state.version || "");
      $("version").textContent = v.slice(0, 7) || "unknown";
      if ($("version").href && v) $("version").href = $("version").href.replace(/[0-9a-f]{7,40}$/, v);
      $("started").textContent = new Date(Date.now() - (state.uptimeSeconds || 0) * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    }
  };
  const ago = () => {
    const s = Math.round((Date.now() - checkedAt) / 1000);
    $("checked").textContent = s < 2 ? "Checked just now." : `Checked ${span(s)} ago.`;
  };
  const check = async () => {
    try {
      const res = await fetch("/health?format=json", { cache: "no-store", headers: { accept: "application/json" } });
      paint(await res.json());
    } catch {
      paint(null);
    }
    checkedAt = Date.now();
    ago();
  };
  paint(JSON.parse($("first").textContent));
  ago();
  setInterval(ago, 1000);
  setInterval(() => { if (!document.hidden) check(); }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
}

/** The whole document. `nonce` goes on the script tag and into the Content-Security-Policy header. */
export function statusHtml(state, nonce) {
  const d = describe(state, span, WORKER_STALE_S, SYNC_STALE_S);
  const version = String(state?.version || "");
  const tag = (id, r) => `<span class="tag" id="${id}" data-tone="${esc(r.tone)}">${esc(r.tag)}</span>`;
  const rows = SERVICES.map(([key, name, what]) => `
        <div class="row">
          <div><h3>${esc(name)}</h3><p>${esc(what)}</p></div>
          <div class="right"><span class="val" id="v-${key}">${esc(d.rows[key].value)}</span>${tag(`t-${key}`, d.rows[key])}</div>
        </div>`).join("");
  const first = JSON.stringify(state ?? null).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#fafaf9">
<title>${esc(d.heading)} · JobWatch status</title>
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/assets/instrument-sans.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style>
</head>
<body>
<header>
  <div class="frame">
    <a class="brand" href="${SITE}" aria-label="JobWatch home"><b>JobWatch</b><i aria-hidden="true">TM</i></a>
    <a class="nav" href="${SITE}">Open JobWatch</a>
  </div>
</header>
<main>
  <div class="frame">
    <section class="title">
      <div>
        <h1 id="heading">${esc(d.heading)}</h1>
        <p class="sub">JobWatch's backend. <span id="checked">Checked just now.</span> This page checks again every ${REFRESH_MS / 1000} seconds.</p>
      </div>
      <div class="state" aria-live="polite">
        <span class="tag big" id="state" data-tone="${esc(d.tone)}"><span class="dot" aria-hidden="true"></span><span id="state-text">${esc(d.tag)}</span></span>
      </div>
    </section>

    <div class="grid">
      <section class="card" aria-labelledby="services">
        <div class="head"><h2 id="services">Services</h2><p>Each part of the backend, as the API sees it right now.</p></div>${rows}
      </section>

      <section class="card" aria-labelledby="build">
        <div class="head"><h2 id="build">This build</h2><p>What is running.</p></div>
        <dl>
          <div class="pair"><dt>Version</dt><dd class="dd">${version ? `<a id="version" href="${REPO}/commit/${esc(version)}" rel="noopener">${esc(version.slice(0, 7))}</a>` : `<span id="version">unknown</span>`}</dd></div>
          <div class="pair"><dt>Started</dt><dd class="dd" id="started">${esc(span(state?.uptimeSeconds))} ago</dd></div>
          <div class="pair"><dt>Region</dt><dd class="dd">${esc(state?.region || "us-west-2")}</dd></div>
        </dl>
        <div class="foot">The same numbers for programs: <a href="/health?format=json">/health?format=json</a></div>
      </section>
    </div>

  </div>
</main>
<script type="application/json" id="first">${first}</script>
<script nonce="${esc(nonce)}">(${client.toString()})(${describe.toString()}, ${span.toString()}, ${REFRESH_MS}, ${WORKER_STALE_S}, ${SYNC_STALE_S});</script>
</body>
</html>`;
}

/** A browser asked (it accepts HTML and did not ask for JSON). curl, checks and monitors get JSON. */
export function wantsHtml(acceptHeader, url) {
  const format = url.searchParams.get("format");
  if (format === "json") return false;
  if (format === "html") return true;
  return /\btext\/html\b/i.test(String(acceptHeader || ""));
}

export function contentSecurityPolicy(nonce) {
  return [
    "default-src 'none'", `script-src 'nonce-${nonce}'`, "style-src 'unsafe-inline'", "font-src 'self'", "img-src 'self' data:",
    "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join("; ");
}
