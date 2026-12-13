// notify.js — the JobWatch card in the bottom-right corner of an application.
//
// One card, styled like the JobWatch app and popup (white, indigo accents,
// rounded), inside a shadow root so the board's CSS never touches it. It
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
//
// In a frame (2026-12-12): a form embedded on a company's own careers page (Ashby's or Greenhouse's embed) sits in
// a frame as tall as the form, so a card pinned to that frame's corner was at the foot of the form, out of sight
// (Orion Sleep: no Autofill to press). There the card is drawn by the tab's top page instead: every call is sent
// to the background (JW_CARD), which puts this file and content/notify-host.js in the top page and passes the
// call on; a press on the card's button comes back the same way (JW_CARD_CLICK). If the top page cannot take it
// (it runs a JobWatch script of its own, or refuses scripts), the card is drawn in the frame as before.
(function () {
  "use strict";
  if (window.__jwNotify) return;

  // The site's design (v0-optimus-delta.vercel.app's, src/index.css): the warm off-white panel with a 10% ink
  // hairline, square, floating on shadow-lg as the header does; square JetBrains Mono tags; black pill buttons.
  // Its faces, shipped with the extension, are added to the page as "JobWatch Sans" and "JobWatch Mono" (system
  // fonts where the page refuses them).
  const CSS = `
    :host { all: initial; }
    .card {
      position: fixed; right: 24px; bottom: 24px; z-index: 2147483647; width: 352px; max-width: calc(100vw - 48px);
      box-sizing: border-box; font-family: 'JobWatch Sans', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
      -webkit-font-smoothing: antialiased; background: #fafaf9; color: #080503; border: 1px solid rgba(8,5,3,.1); border-radius: 0; overflow: hidden; line-height: 1.4; text-align: left; letter-spacing: normal;
      box-shadow: 0 10px 15px -3px rgba(0,0,0,.1), 0 4px 6px -4px rgba(0,0,0,.1);
      transform: translateY(20px); opacity: 0; transition: transform 200ms cubic-bezier(.33,1,.68,1), opacity 200ms cubic-bezier(.33,1,.68,1);
    }
    /* In over 280ms, out over 200ms (the site's panel timing, ease-out). */
    .card.on { transform: translateY(0); opacity: 1; transition-duration: 280ms; }
    .card.lift { bottom: 96px; }
    .card * { box-sizing: border-box; }
    .head { display: flex; align-items: center; gap: 10px; padding: 14px 16px 0; }
    .logo { width: 28px; height: 28px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; overflow: hidden;
      background: transparent; color: #080503; font-family: inherit; font-size: 14px; font-weight: 500; line-height: 1; }
    .logo img { width: 100%; height: 100%; display: block; }
    .title { flex: 1; font-size: 17px; font-weight: 400; color: #080503; letter-spacing: -0.025em; }
    /* The site's Badge: square, JetBrains Mono, a hairline in its tone. */
    .pill { display: inline-flex; align-items: center; font-family: 'JobWatch Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; line-height: 16px; font-weight: 400;
      padding: 2px 8px; border-radius: 0; border: 1px solid rgba(8,5,3,.1); background: transparent; color: #080503; white-space: nowrap; }
    .card.success .pill { border-color: rgba(5,150,105,.25); color: #047857; }
    .card.warning .pill { border-color: rgba(8,5,3,.25); background: rgba(8,5,3,.04); color: #080503; }
    .card.error .pill { border-color: rgba(220,38,38,.25); color: #b91c1c; }
    .x { border: 0; background: transparent; color: #9a918a; cursor: pointer; padding: 4px; border-radius: 999px; display: flex; }
    .x:hover { color: #080503; background: rgba(8,5,3,.05); }
    .x svg { width: 16px; height: 16px; }
    .body { padding: 10px 16px 16px; }
    .row { display: flex; gap: 10px; align-items: flex-start; }
    .body.bare { padding: 0 16px 14px; }
    .body.bare .row { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .ico { width: 20px; height: 20px; flex-shrink: 0; margin-top: 1px; color: #080503; }
    .card.success .ico { color: #047857; } .card.warning .ico { color: #080503; } .card.error .ico { color: #dc2626; }
    .spin { animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .msg { flex: 1; font-size: 13px; line-height: 1.55; color: #5e534a; margin: 0; word-break: break-word; }
    .items { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 168px; overflow: auto; scrollbar-width: none; }
    .items::-webkit-scrollbar { display: none; }
    .items li { display: flex; gap: 8px; align-items: flex-start; font-size: 12px; line-height: 1.45; color: #080503;
      background: transparent; border: 1px solid rgba(8,5,3,.1); border-radius: 0; padding: 6px 10px; }
    .items li::before { content: ""; width: 6px; height: 6px; border-radius: 999px; background: #080503; flex-shrink: 0; margin-top: 6px; }
    .card.error .items li { border-color: rgba(220,38,38,.25); color: #b91c1c; }
    .card.error .items li::before { background: #dc2626; }
    .btn { margin-top: 14px; width: 100%; min-height: 40px; border: 0; border-radius: 999px; padding: 9px 20px; cursor: pointer;
      font-family: inherit; font-size: 14px; font-weight: 500; line-height: 1.25; color: #fafaf9; background: #080503;
      transition: background-color 120ms cubic-bezier(.33,1,.68,1), opacity 120ms cubic-bezier(.33,1,.68,1); display: flex; align-items: center; justify-content: center; gap: 8px; }
    .btn:hover:not(:disabled) { background: rgba(8,5,3,.9); }
    .btn:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(8,5,3,.5); }
    .btn:disabled { opacity: .5; cursor: default; }
    /* Submit: the same black pill (the site has one primary button). */
    .btn.green { background: #080503; color: #fafaf9; } .btn.green:hover:not(:disabled) { background: rgba(8,5,3,.9); }
    .btn svg { width: 16px; height: 16px; }
    .progress { height: 2px; margin: 14px -16px -16px; overflow: hidden; background: rgba(8,5,3,.05); display: none; }
    /* The moving line at the foot of the card is not shown while working: the pill and the progress line say it (2026-12-05). */
    .progress::after { content: ""; display: block; height: 100%; width: 40%; background: #080503; animation: prog 1.1s linear infinite; }
    @keyframes prog { from { transform: translateX(-100%); } to { transform: translateX(260%); } }
    /* Required fields as a soft wash behind the card. Two passes in one colour:
       it fills as fields go in, drains when the check before Submit starts, and
       fills again as each is confirmed. No line, no numbers; the pill names the stage. */
    /* Full width, scaled from the left (a transform: the width is never animated). */
    .wash { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; transform: scaleX(0); transform-origin: left center; pointer-events: none; transition: transform 280ms cubic-bezier(.33,1,.68,1); z-index: 0; background: rgba(8,5,3,.04); }
    .head, .body { position: relative; z-index: 1; }
    .card.metered .row .ico { display: none; }
    .card.metered .progress { display: none; }
    /* The emailed security code (otp): square mono cells. */
    .otp { display: flex; gap: 6px; margin: 14px 0 2px; justify-content: center; }
    .cell { width: 34px; height: 42px; border-radius: 0; display: flex; align-items: center; justify-content: center;
      font-family: 'JobWatch Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 19px; font-weight: 500; color: #080503; background: transparent;
      border: 1px solid rgba(8,5,3,.15); transition: border-color 120ms cubic-bezier(.33,1,.68,1), background-color 120ms cubic-bezier(.33,1,.68,1), color 120ms cubic-bezier(.33,1,.68,1), transform 200ms cubic-bezier(.33,1,.68,1); }
    .otp.waiting .cell { background: rgba(8,5,3,.06); animation: pulse 2s cubic-bezier(.4,0,.6,1) infinite; }
    .otp.waiting .cell:nth-child(2) { animation-delay: .08s; } .otp.waiting .cell:nth-child(3) { animation-delay: .16s; } .otp.waiting .cell:nth-child(4) { animation-delay: .24s; }
    .otp.waiting .cell:nth-child(5) { animation-delay: .32s; } .otp.waiting .cell:nth-child(6) { animation-delay: .4s; } .otp.waiting .cell:nth-child(7) { animation-delay: .48s; } .otp.waiting .cell:nth-child(8) { animation-delay: .56s; }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .5; } }
    .cell.cur { border-color: #080503; box-shadow: 0 0 0 3px rgba(8,5,3,.1); transform: translateY(-2px); }
    .cell .ch { display: inline-block; animation: drop 200ms cubic-bezier(.33,1,.68,1) both; }
    @keyframes drop { from { opacity: 0; transform: translateY(-10px) scale(.7); } to { opacity: 1; transform: none; } }
    .otp.done .cell { border-color: rgba(5,150,105,.35); color: #047857; }
    .otp.done .cell:nth-child(n) { animation: settle 280ms cubic-bezier(.33,1,.68,1) both; }
    @keyframes settle { 0% { transform: scale(1); } 40% { transform: scale(1.08); } 100% { transform: scale(1); } }
    .otp.failed { animation: shake 280ms cubic-bezier(.33,1,.68,1); } .otp.failed .cell { border-color: rgba(220,38,38,.35); color: #b91c1c; }
    @keyframes shake { 0%, 100% { transform: none; } 20% { transform: translateX(-6px); } 40% { transform: translateX(6px); } 60% { transform: translateX(-4px); } 80% { transform: translateX(4px); } }
    .timer { font-family: 'JobWatch Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #5e534a; text-align: center; margin-top: 8px; font-variant-numeric: tabular-nums; }
    /* Reduced motion: the card and each typed digit still fade in; nothing slides, grows, shakes or loops. */
    @keyframes fade { from { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) {
      .card, .card.on { transform: none; transition-property: opacity; }
      .cell { transition-property: border-color, background-color, color; } .cell.cur { transform: none; }
      .cell .ch { animation-name: fade !important; }
      .otp.waiting .cell, .otp.done .cell, .otp.failed, .progress::after { animation: none !important; }
    }
  `;
  // The lighthouse app icon (web-accessible, manifest.json); the letter stays if the page refuses the image.
  let LOGO = "J";
  try { const u = chrome.runtime.getURL("icons/icon48.png"); if (u) LOGO = `<img src="${u}" alt="" onerror="this.replaceWith('J')">`; } catch (_) { /* no extension context: the letter */ }
  // A font face declared inside a shadow root is not used, so the faces are added to the page's own font list under
  // names no page uses; a page whose policy refuses extension fonts keeps the system fonts.
  try {
    for (const [name, file, weight] of [["JobWatch Sans", "fonts/InstrumentSans-Latin.woff2", "400 700"], ["JobWatch Mono", "fonts/JetBrainsMono-Latin.woff2", "100 800"]]) {
      if (document.fonts.check?.(`12px '${name}'`)) continue;
      const face = new FontFace(name, `url(${chrome.runtime.getURL(file)}) format("woff2")`, { weight, display: "swap" });
      document.fonts.add(face); face.load().catch(() => {});
    }
  } catch (_) { /* the system fonts */ }
  // Heroicons (20 solid / 24 outline paths).
  const ICON = {
    idle: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M15.98 1.804a1 1 0 0 0-1.96 0l-.24 1.192a1 1 0 0 1-.784.785l-1.192.238a1 1 0 0 0 0 1.962l1.192.238a1 1 0 0 1 .785.785l.238 1.192a1 1 0 0 0 1.962 0l.238-1.192a1 1 0 0 1 .785-.785l1.192-.238a1 1 0 0 0 0-1.962l-1.192-.238a1 1 0 0 1-.785-.785l-.238-1.192ZM6.949 5.684a1 1 0 0 0-1.898 0l-.683 2.051a1 1 0 0 1-.633.633l-2.051.683a1 1 0 0 0 0 1.898l2.051.684a1 1 0 0 1 .633.632l.683 2.051a1 1 0 0 0 1.898 0l.683-2.051a1 1 0 0 1 .633-.633l2.051-.683a1 1 0 0 0 0-1.898l-2.051-.683a1 1 0 0 1-.633-.633L6.95 5.684Z"/></svg>',
    working: '<svg class="spin" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".2" stroke-width="3"/><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
    info: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-7-4a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM9 9a.75.75 0 0 0 0 1.5h.253a.25.25 0 0 1 .244.304l-.459 2.066A1.75 1.75 0 0 0 10.747 15H11a.75.75 0 0 0 0-1.5h-.253a.25.25 0 0 1-.244-.304l.459-2.066A1.75 1.75 0 0 0 9.253 9H9Z" clip-rule="evenodd"/></svg>',
    success: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z" clip-rule="evenodd"/></svg>',
    warning: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clip-rule="evenodd"/></svg>',
    error: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clip-rule="evenodd"/></svg>',
  };
  const X_ICON = '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"/></svg>';
  const SEND_ICON = '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M3.105 2.288a.75.75 0 0 0-.826.95l1.414 4.926A1.5 1.5 0 0 0 5.135 9.25h6.115a.75.75 0 0 1 0 1.5H5.135a1.5 1.5 0 0 0-1.442 1.086l-1.414 4.926a.75.75 0 0 0 .826.95 28.897 28.897 0 0 0 15.293-7.155.75.75 0 0 0 0-1.114A28.897 28.897 0 0 0 3.105 2.288Z"/></svg>';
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
    const frac = (n, d) => Math.max(0, Math.min(1, d ? n / d : 0));
    const checking = meter.checkTotal > 0;
    // Filling: a sliver from the start, so the wash is seen before the first
    // field is in. Checking: the same wash, from empty again.
    fill.style.transform = `scaleX(${checking ? frac(meter.checked, meter.checkTotal) : Math.max(0.04, frac(meter.filled, meter.total))})`;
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
          await (window.__jwWait ? window.__jwWait(stepMs) : new Promise((r) => setTimeout(r, stepMs)));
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

  const local = { show, launcher, hide, otp, progress };
  let framed = false;
  try { framed = window.top !== window; } catch (_) { framed = true; }
  if (!framed || !chrome?.runtime?.sendMessage) { window.__jwNotify = local; return; }

  // ── In a frame: the top page draws the card ───────────────────────────────
  const handlers = new Map(); // id -> the button's handler, kept until the card shows something else
  let nextId = 1, inFrame = false, lastDraw = null;
  /** Functions cannot cross to another page: each is kept here and named by an id. */
  const pack = (v) => {
    if (typeof v === "function") { const id = `${nextId++}`; handlers.set(id, v); return { __jwHandler: id }; }
    if (Array.isArray(v)) return v.map(pack);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x)]));
    return v;
  };
  function call(method, args) {
    if (inFrame) return local[method](...args);
    // What the card shows now replaces what it showed: the older buttons are gone with it.
    if (method === "show" || method === "launcher" || method === "hide") handlers.clear();
    if (method !== "progress") lastDraw = method === "hide" ? null : { method, args };
    let sent = pack(args);
    // The launcher is asked for again and again by some pages, and the card leaves one already showing alone: its
    // button keeps one name, so the press finds the newest handler.
    if (method === "launcher" && typeof args[0]?.onClick === "function") {
      handlers.clear();
      handlers.set("launcher", args[0].onClick);
      sent = [{ ...pack({ ...args[0], onClick: null }), onClick: { __jwHandler: "launcher" } }];
    }
    const fallBack = () => {
      if (inFrame) return;
      inFrame = true;
      // The top page will not draw it: the card goes here, starting with what it should be showing now.
      if (lastDraw) local[lastDraw.method](...lastDraw.args);
    };
    try {
      chrome.runtime.sendMessage({ type: "JW_CARD", method, args: sent }, (res) => { if (chrome.runtime.lastError || !res?.ok) fallBack(); });
    } catch (_) { fallBack(); }
    return undefined;
  }
  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (m?.type !== "JW_CARD_CLICK") return;
      const fn = handlers.get(String(m.id));
      if (fn) { try { fn(); } catch (e) { console.warn("[JobWatch] card button:", e?.message || e); } }
    });
  } catch (_) { /* no messages: the first call falls back to this frame */ }

  window.__jwNotify = {
    show: (...a) => call("show", a),
    launcher: (...a) => call("launcher", a),
    hide: (...a) => call("hide", a),
    progress: (...a) => call("progress", a),
    // The typing of the emailed code is in step with the page: the caller waits as long as the animation takes.
    otp: (o = {}) => {
      const r = call("otp", [o]);
      if (inFrame) return r;
      const n = o.state === "typing" ? Math.max(String(o.code || "").length || o.length || 8, 4) : 0;
      return new Promise((done) => setTimeout(done, n * (o.stepMs || 90)));
    },
  };
})();
