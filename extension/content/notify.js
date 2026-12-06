// notify.js — the JobWatch card in the bottom-right corner of an application.
//
// One card, styled like the JobWatch app and popup (white, teal accents,
// IBM Plex Sans), inside a shadow root so the board's CSS never touches it. It
// starts as the Autofill launcher; nothing fills until the person presses it.
// After that it shows progress, what still needs the person, errors, and the
// optional Submit button (which the person presses too).
//
// Shared by content/ashby.js, greenhouse.js, lever.js and universal.js (listed
// before them in the manifest, same isolated world):
//   __jwNotify.launcher({ text, label, onClick })   the Autofill button
//   __jwNotify.show(text, type?, { action?, items?, sticky? })
//        type: working | info | success | warning | error (guessed from the text)
//        action: { label, onClick(button) }   items: ["Field label", ...]
//   __jwNotify.otp({ state, code?, length?, stepMs?, text? })
//        the emailed security code, animated: "waiting" (shimmering boxes and
//        a timer), "typing" (each character drops into its box, in step with
//        the page), "done" (green), "failed" (a shake)
//   __jwNotify.hide()
(function () {
  "use strict";
  if (window.__jwNotify) return;

  // The web app's theme, always light (the card sits on someone else's page):
  // white card, teal accent, success/warning/error tones, Lucide icons,
  // IBM Plex Sans bundled with the extension (system font if it fails to load).
  // @font-face is ignored inside a shadow root, so the faces go to the
  // document's FontFaceSet under names no page uses.
  if (!window.__jwFonts) {
    window.__jwFonts = true;
    try {
      const url = (f) => chrome.runtime.getURL(`fonts/${f}`);
      for (const [family, file, weight] of [["JobWatch Plex Sans", "ibm-plex-sans-latin-var.woff2", "400 700"], ["JobWatch Plex Mono", "ibm-plex-mono-latin-400.woff2", "400"], ["JobWatch Plex Mono", "ibm-plex-mono-latin-500.woff2", "500"]]) {
        const face = new FontFace(family, `url(${url(file)}) format("woff2")`, { weight, display: "swap" });
        document.fonts.add(face);
        face.load().catch(() => {});
      }
    } catch (_) { /* system font */ }
  }
  const CSS = `
    :host { all: initial; }
    .card {
      position: fixed; right: 24px; bottom: 24px; z-index: 2147483647; width: 352px; max-width: calc(100vw - 48px);
      box-sizing: border-box; font-family: 'JobWatch Plex Sans', 'IBM Plex Sans', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      -webkit-font-smoothing: antialiased; background: #fff; color: #0b1220; border-radius: 16px; overflow: hidden; line-height: 1.4; text-align: left; letter-spacing: normal;
      box-shadow: 0 0 0 1px #e5e7eb, 0 20px 40px -8px rgba(17,24,39,.22), 0 8px 16px -6px rgba(17,24,39,.12);
      transform: translateY(20px); opacity: 0; transition: transform .3s cubic-bezier(.22,1,.36,1), opacity .2s ease;
    }
    .card.on { transform: translateY(0); opacity: 1; }
    .card.lift { bottom: 96px; }
    .card * { box-sizing: border-box; }
    .head { display: flex; align-items: center; gap: 10px; padding: 14px 16px 0; }
    .logo { width: 28px; height: 28px; flex-shrink: 0; display: flex; }
    .logo svg { width: 28px; height: 28px; display: block; }
    .title { flex: 1; font-size: 14px; font-weight: 600; color: #0b1220; }
    .pill { display: inline-flex; align-items: center; font-size: 11px; line-height: 16px; font-weight: 600; padding: 2px 8px; border-radius: 6px;
      background: #a8e2da; color: #0c6962; box-shadow: inset 0 0 0 1px rgba(15,118,110,.12); white-space: nowrap; }
    .card.success .pill { background: #e4f3de; color: #146a00; box-shadow: inset 0 0 0 1px rgba(25,129,0,.2); }
    .card.warning .pill { background: #ffce2f; color: #2b2100; box-shadow: none; }
    .card.error .pill { background: #fbe7e8; color: #b3262f; box-shadow: inset 0 0 0 1px rgba(201,48,58,.2); }
    .x { border: 0; background: transparent; color: #5b6778; cursor: pointer; padding: 4px; border-radius: 6px; display: flex; }
    .x:hover { color: #0b1220; background: #eef1f5; }
    .x svg { width: 16px; height: 16px; }
    .body { padding: 10px 16px 16px; }
    .row { display: flex; gap: 10px; align-items: flex-start; }
    .body.bare { padding: 0 16px 14px; }
    .body.bare .row { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .ico { width: 20px; height: 20px; flex-shrink: 0; margin-top: 1px; color: #0f766e; }
    .card.success .ico { color: #198100; } .card.warning .ico { color: #a87a00; } .card.error .ico { color: #c9303a; }
    .spin { animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .msg { flex: 1; font-size: 13px; line-height: 1.55; color: #3a485b; margin: 0; word-break: break-word; }
    .items { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 168px; overflow: auto; scrollbar-width: none; }
    .items::-webkit-scrollbar { display: none; }
    .items li { display: flex; gap: 8px; align-items: flex-start; font-size: 12px; line-height: 1.45; color: #0b1220;
      background: #fff6d6; border-radius: 6px; padding: 6px 10px; box-shadow: inset 0 0 0 1px rgba(214,160,0,.3); }
    .items li::before { content: ""; width: 6px; height: 6px; border-radius: 999px; background: #e0a800; flex-shrink: 0; margin-top: 6px; }
    .card.error .items li { background: #fbe7e8; box-shadow: inset 0 0 0 1px rgba(201,48,58,.2); }
    .card.error .items li::before { background: #c9303a; }
    .btn { margin-top: 14px; width: 100%; border: 0; border-radius: 6px; padding: 9px 14px; cursor: pointer;
      font-family: inherit; font-size: 13px; font-weight: 600; line-height: 1.25; color: #fff; background: #0f766e;
      box-shadow: 0 1px 2px rgba(0,0,0,.05); transition: background-color .15s, opacity .15s;
      display: flex; align-items: center; justify-content: center; gap: 8px; }
    .btn:hover:not(:disabled) { background: #0c6962; }
    .btn:focus-visible { outline: 2px solid #0f766e; outline-offset: 2px; }
    .btn:disabled { opacity: .5; cursor: default; }
    .btn.green { background: #198100; } .btn.green:hover:not(:disabled) { background: #146a00; }
    .btn svg { width: 16px; height: 16px; }
    .progress { height: 3px; margin: 14px -16px -16px; overflow: hidden; background: #e0f2ef; display: none; }
    /* The moving line at the foot of the card is not shown while working: the pill and the progress line say it (2026-12-05). */
    .progress::after { content: ""; display: block; height: 100%; width: 40%; background: #0f766e; animation: prog 1.1s ease-in-out infinite; }
    @keyframes prog { from { transform: translateX(-100%); } to { transform: translateX(260%); } }
    /* Required fields as a soft wash behind the card. Two passes in one colour:
       it fills as fields go in, drains when the check before Submit starts, and
       fills again as each is confirmed. No line, no numbers; the pill names the stage. */
    .wash { position: absolute; left: 0; top: 0; bottom: 0; width: 0; pointer-events: none; transition: width .45s ease; z-index: 0; background: #e0f2ef; }
    .head, .body { position: relative; z-index: 1; }
    .card.metered .row .ico { display: none; }
    .card.metered .progress { display: none; }
    @media (prefers-reduced-motion: reduce) { .wash { transition: none; } }
    /* The emailed security code (otp). */
    .otp { display: flex; gap: 6px; margin: 14px 0 2px; justify-content: center; }
    .cell { width: 34px; height: 42px; border-radius: 10px; display: flex; align-items: center; justify-content: center;
      font-family: 'JobWatch Plex Mono', 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 19px; font-weight: 500; color: #0b1220; background: #f5f7fa;
      box-shadow: inset 0 0 0 1px rgba(0,0,0,.12); transition: box-shadow .25s ease, background-color .3s ease, color .3s ease, transform .25s cubic-bezier(.22,1,.36,1); }
    .otp.waiting .cell { background: linear-gradient(90deg, #eef1f5 0%, #e0f2ef 50%, #eef1f5 100%); background-size: 200% 100%; animation: shimmer 1.4s ease-in-out infinite; }
    .otp.waiting .cell:nth-child(2) { animation-delay: .08s; } .otp.waiting .cell:nth-child(3) { animation-delay: .16s; } .otp.waiting .cell:nth-child(4) { animation-delay: .24s; }
    .otp.waiting .cell:nth-child(5) { animation-delay: .32s; } .otp.waiting .cell:nth-child(6) { animation-delay: .4s; } .otp.waiting .cell:nth-child(7) { animation-delay: .48s; } .otp.waiting .cell:nth-child(8) { animation-delay: .56s; }
    @keyframes shimmer { 0% { background-position: 100% 0; } 100% { background-position: -100% 0; } }
    .cell.cur { box-shadow: inset 0 0 0 2px #0f766e, 0 0 0 4px rgba(15,118,110,.15); transform: translateY(-2px); }
    .cell .ch { display: inline-block; animation: drop .32s cubic-bezier(.22,1,.36,1) both; }
    @keyframes drop { from { opacity: 0; transform: translateY(-10px) scale(.7); } to { opacity: 1; transform: none; } }
    .otp.done .cell { background: #e4f3de; color: #146a00; box-shadow: inset 0 0 0 1px rgba(25,129,0,.35); }
    .otp.done .cell:nth-child(n) { animation: settle .4s ease both; }
    @keyframes settle { 0% { transform: scale(1); } 40% { transform: scale(1.08); } 100% { transform: scale(1); } }
    .otp.failed { animation: shake .4s ease; } .otp.failed .cell { background: #fbe7e8; box-shadow: inset 0 0 0 1px rgba(201,48,58,.35); color: #b3262f; }
    @keyframes shake { 0%, 100% { transform: none; } 20% { transform: translateX(-6px); } 40% { transform: translateX(6px); } 60% { transform: translateX(-4px); } 80% { transform: translateX(4px); } }
    .timer { font-size: 12px; color: #3a485b; text-align: center; margin-top: 8px; font-variant-numeric: tabular-nums; }
    @media (prefers-reduced-motion: reduce) {
      .otp.waiting .cell, .cell .ch, .otp.done .cell, .otp.failed, .card, .progress::after { animation: none !important; transition: none !important; }
    }
  `;
  // Lucide icons (24 viewBox, stroke 2); the spinner is drawn by hand.
  const LUCIDE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  const ICON = {
    idle: LUCIDE + '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/></svg>',
    working: '<svg class="spin" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".2" stroke-width="3"/><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
    info: LUCIDE + '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
    success: LUCIDE + '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
    warning: LUCIDE + '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    error: LUCIDE + '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>',
  };
  const X_ICON = LUCIDE + '<path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const SEND_ICON = LUCIDE + '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/></svg>';
  const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#0f766e"/><path d="M18 8v10a5.5 5.5 0 0 1-11 0" fill="none" stroke="#fff" stroke-width="3.25" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="9" r="2.75" fill="#5eead4"/></svg>';
  const PILL = { working: "Working", info: "JobWatch", success: "Done", warning: "Needs you", error: "Error", idle: "Ready" };

  let host = null, root = null, card = null, hideTimer = null, keeper = null;
  function ensure() {
    if (card && host?.isConnected) return;
    host = document.createElement("div");
    host.id = "jw-notify";
    // A board's own rules reach the host element (Ashby sets line-height: 0
    // on it, which collapsed the pill) and win over :host; an inline
    // !important reset does not lose to them.
    host.setAttribute("style", "all: initial !important;");
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style><div class="card">
      <div class="head"><div class="logo">${LOGO}</div><div class="title">JobWatch</div><span class="pill"></span><button class="x" title="Close" aria-label="Close">${X_ICON}</button></div>
      <div class="body"></div></div>`;
    card = root.querySelector(".card");
    root.querySelector(".x").addEventListener("click", hide);
    // On <html>, not <body>: a board that re-renders its body after loading
    // (React recovering from a hydration error: Lyft, Anthropic, Checkr)
    // wiped the card with it. And if it is removed anyway, it goes back.
    document.documentElement.appendChild(host);
    // React can replace the whole <html> element, so a check every second
    // (cheap) re-attaches the card to whichever <html> the page has now.
    if (!keeper) keeper = setInterval(() => { if (host && card && !host.isConnected && document.documentElement) document.documentElement.appendChild(host); }, 1000);
    requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add("on")));
  }

  /** Drop the emoji and "JobWatch:" prefixes the scripts' messages carry. */
  function tidy(text) {
    return String(text || "")
      .replace(/^(\p{Extended_Pictographic}|\p{Emoji_Presentation}|️|\s)+/u, "")
      .replace(/^JobWatch:?\s*/i, "")
      .replace(/^./, (c) => c.toUpperCase());
  }
  function guess(text) {
    const t = String(text || "");
    if (/^❌|failed|could not|couldn't|error/i.test(t)) return "error";
    if (/^(⚠️|🛑)|complete manually|needs you|already applied|did not accept|sign in/i.test(t)) return "warning";
    if (/^✅|filled all|recorded|review, then|submitted/i.test(t)) return "success";
    if (/^(⏳|🤖|✍️|🔍|🔄)|…$|\.\.\.$|is (reading|working|filling|checking|adding)|computing|reading|fetching|filling \d|checking/i.test(t)) return "working";
    // Steps on the way to Submit that end in a field's name, not in "…".
    if (/\b(fixing|filling|asking ai|trying submit|submitting|did not confirm; trying)\b/i.test(t) && !/press submit|need you|needs you/i.test(t)) return "working";
    return "info";
  }

  /** The stage a working message is in, for the pill: Reading… → Computing… → Filling… → Checking… → Submitting… */
  function stageOf(text) {
    const t = String(text || "");
    if (/submitt|trying submit|accepted the application|still sending/i.test(t)) return "Submitting…";
    if (/asking ai|ai (is|to)|fixing|fixed \d|repair/i.test(t)) return "Fixing…";
    if (/check|verif|before submit/i.test(t)) return "Checking…";
    if (/fill|attach|upload/i.test(t)) return "Filling…";
    if (/comput|your answers|fetching|profile/i.test(t)) return "Computing…";
    if (/read/i.test(t)) return "Reading…";
    return PILL.working;
  }

  // Rippling keeps its Apply button fixed in the bottom right corner, where
  // the card sits: the card moves up so the button can be pressed (2026-12-05).
  const LIFT = /(^|\.)ats\.rippling\.com$/.test(location.hostname) ? " lift" : "";
  function render(text, type, { action = null, items = null, label = null } = {}) {
    ensure();
    if (typeof otpTimer !== "undefined") clearInterval(otpTimer);
    clearTimeout(hideTimer);
    card.className = `card on ${type}${LIFT}`;
    root.querySelector(".pill").textContent = label || (type === "working" ? stageOf(text) : PILL[type]) || "JobWatch";
    const body = root.querySelector(".body");
    // While working the card shows no sentence at all ("Auto-apply:
    // submitting…", "asking AI to fix: …", "Checking 4 of 8: …"): the pill
    // names the stage and the line along the bottom shows how far it is. The text stays for
    // screen readers. A message that needs the person, an error, or a result
    // is shown in full as before.
    // The same for the plain "submitted and recorded" result: the pill says Done.
    const bare = !items?.length && !action && (type === "working" || (type === "success" && /submitted( and recorded)?\.?$|accepted the application\.?$/i.test(String(text || "").trim())));
    body.innerHTML = `<div class="row"><span class="ico">${ICON[type] || ICON.info}</span><p class="msg"></p></div>`;
    body.querySelector(".msg").textContent = tidy(text);
    body.classList.toggle("bare", bare);
    if (items?.length) {
      const ul = document.createElement("ul");
      ul.className = "items";
      for (const it of items.slice(0, 12)) { const li = document.createElement("li"); li.textContent = it; ul.appendChild(li); }
      if (items.length > 12) { const li = document.createElement("li"); li.textContent = `+${items.length - 12} more`; ul.appendChild(li); }
      body.appendChild(ul);
    }
    if (action) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn${/submit/i.test(action.label) ? " green" : ""}`;
      b.innerHTML = /submit/i.test(action.label) ? SEND_ICON : /autofill/i.test(action.label) ? ICON.idle : "";
      b.append(action.label);
      b.addEventListener("click", () => { b.disabled = true; action.onClick(b); });
      body.appendChild(b);
    }
    const bar = document.createElement("div");
    bar.className = "progress";
    body.appendChild(bar);
    drawMeter();
  }

  // Required fields, counted before the fill: how many are in, then how many
  // the check before Submit has confirmed. Shown in place of the spinner while
  // the card is working, as a wash behind it. progress({ total, filled?, checked?, checkTotal? }); null clears it.
  let meter = null;
  function drawMeter() {
    if (!card || !root) return;
    const on = !!meter && meter.total > 0 && card.classList.contains("working");
    card.classList.toggle("metered", on);
    let fill = card.querySelector(".wash");
    if (!on) { fill?.remove(); return; }
    if (!fill) { fill = document.createElement("div"); fill.className = "wash"; card.insertBefore(fill, card.firstChild); }
    const pct = (n, d) => `${Math.max(0, Math.min(100, d ? (n / d) * 100 : 0))}%`;
    const checking = meter.checkTotal > 0;
    // Filling: a sliver from the start, so the wash is seen before the first
    // field is in. Checking: the same wash, from empty again.
    fill.style.width = checking ? pct(meter.checked, meter.checkTotal) : `max(4%, ${pct(meter.filled, meter.total)})`;
  }
  function progress(p) {
    if (!p) { meter = null; drawMeter(); return; }
    meter = { total: 0, filled: 0, checked: 0, checkTotal: 0, ...(meter || {}), ...p };
    drawMeter();
  }

  function show(text, type, opts = {}) {
    let t = !type || type === "info" ? guess(text) : type;
    if (opts.items?.length && (t === "info" || t === "success")) t = "warning"; // fields left for the person
    render(text, t, opts);
    if (opts.autoHideMs) hideTimer = setTimeout(hide, opts.autoHideMs);
  }
  function launcher({ text = "Fill this application from your JobWatch profile. You review and submit.", label = "Autofill", onClick }) {
    // Already showing this launcher: leave it (no flicker on repeated calls).
    if (card?.isConnected && card.classList.contains("idle") && root.querySelector(".btn")?.textContent === label && root.querySelector(".msg")?.textContent === tidy(text)) return;
    render(text, "idle", { action: { label, onClick } });
  }
  // The emailed security code: one panel, updated in place so it never flickers.
  let otpTimer = null, otpRun = 0;
  function otp({ state = "waiting", code = "", length = 0, stepMs = 90, text = "" } = {}) {
    const n = Math.max(code.length || length || 8, 4);
    const msg = text || { waiting: "Waiting for the security code email…", typing: "Code found. Typing it in…", done: "Code entered. Submitting…", failed: "The code did not work." }[state] || "";
    const type = state === "done" ? "success" : state === "failed" ? "error" : "working";
    let panel = root?.querySelector(".otp");
    if (!panel || panel.children.length !== n || !card?.isConnected) {
      render(msg, type, { label: "Security code" });
      const body = root.querySelector(".body");
      panel = document.createElement("div");
      panel.className = "otp";
      for (let i = 0; i < n; i++) { const c = document.createElement("div"); c.className = "cell"; panel.appendChild(c); }
      const timer = document.createElement("div");
      timer.className = "timer";
      body.insertBefore(panel, body.querySelector(".progress"));
      body.insertBefore(timer, body.querySelector(".progress"));
    } else {
      card.className = `card on ${type}${LIFT}`;
      root.querySelector(".pill").textContent = "Security code";
      root.querySelector(".ico").innerHTML = ICON[type];
      root.querySelector(".msg").textContent = tidy(msg);
    }
    const run = ++otpRun;
    clearInterval(otpTimer);
    const timer = root.querySelector(".timer");
    const cells = [...panel.children];
    panel.className = `otp ${state}`;
    timer.textContent = "";
    if (state === "waiting") {
      cells.forEach((c) => { c.textContent = ""; c.classList.remove("cur"); });
      const t0 = Date.now();
      const tick = () => { const s = Math.floor((Date.now() - t0) / 1000); timer.textContent = `Checking Gmail · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
      tick();
      otpTimer = setInterval(tick, 1000);
      return Promise.resolve();
    }
    if (state === "typing") {
      // One character at a time, the box being typed lit, in step with the page.
      return (async () => {
        for (let i = 0; i < cells.length; i++) {
          if (run !== otpRun) return;
          cells.forEach((c, k) => c.classList.toggle("cur", k === i));
          const ch = document.createElement("span");
          ch.className = "ch";
          ch.textContent = code[i] || "";
          cells[i].replaceChildren(ch);
          await new Promise((r) => setTimeout(r, stepMs));
        }
        cells.forEach((c) => c.classList.remove("cur"));
      })();
    }
    cells.forEach((c, i) => { c.classList.remove("cur"); if (code[i] && !c.textContent) c.textContent = code[i]; });
    return Promise.resolve();
  }
  function hide() {
    clearInterval(otpTimer);
    if (!card) return;
    card.classList.remove("on");
    const h = host;
    setTimeout(() => h?.remove(), 300);
    card = null; host = null; root = null;
    meter = null;
  }

  window.__jwNotify = { show, launcher, hide, otp, progress };
})();
