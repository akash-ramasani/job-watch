// highlight.js — the moving outline that follows JobWatch down a form.
//
// One floating frame, drawn around the whole question (label, help text and
// control) that is being filled right now. It glides from question to
// question top to bottom on a spring, pulses while the answer is going in, turns green
// when the answer took and amber when the field is left for the person, then
// fades out when the pass is done. Pointer events pass through it, so it never
// gets in the way of the form.
//
// Shared by content/ashby.js, greenhouse.js, lever.js and universal.js
// (listed before them in the manifest, same isolated world):
//   __jwHL.focus(el, "Filling: Email")   move the frame to el
//   __jwHL.mark(true | false, text?)     colour the current frame
//   __jwHL.hide()                        fade out
//   await __jwHL.glide(el)               smooth-scroll el to the middle (never back up
//                                        past a field already on screen), wait for it to settle
//
// And the one check of the whole form before Submit or the step's button (every board):
//   await __jwVerify.run({ items, say, submit }) -> [{ item, state, note }]
//   __jwVerify.read(el | [els])  -> { filled, text }   what a field shows now
//   __jwVerify.same(want, got, kind)                   does it hold the intended answer
// See the comment at __jwVerify below.
(function () {
  "use strict";
  if (window.__jwHL) return;

  const PAD = 8;
  const STYLE_ID = "jw-hl-style";
  // Position and size move together on one spring, stepped every display frame
  // (2026-11-12: CSS transitions re-aimed by a 120 ms timer restarted mid-glide
  // and stuttered). The pulse is an opacity change on a layer, so the GPU
  // draws it without repainting the page.
  const CSS_TEXT = `
    #jw-hl {
      position: absolute; top: 0; left: 0; z-index: 2147483646; pointer-events: none;
      box-sizing: border-box; border-radius: 2px; opacity: 0;
      /* The site's ink (v0-optimus-delta.vercel.app's foreground): a square ink frame and a soft ink halo. */
      border: 2px solid rgba(8,5,3, 0.9);
      background: rgba(8,5,3, 0.025);
      box-shadow: 0 0 0 4px rgba(8,5,3, 0.08), 0 12px 32px rgba(8,5,3, 0.10);
      transition: border-color 200ms cubic-bezier(.33,1,.68,1), background-color 200ms cubic-bezier(.33,1,.68,1), box-shadow 200ms cubic-bezier(.33,1,.68,1), opacity 200ms cubic-bezier(.33,1,.68,1);
      will-change: transform, width, height, opacity;
      contain: layout style;
    }
    #jw-hl::after {
      content: ""; position: absolute; inset: -2px; border-radius: inherit; pointer-events: none;
      box-shadow: 0 0 0 7px rgba(8,5,3, 0.07), 0 14px 36px rgba(8,5,3, 0.12);
      opacity: 0; will-change: opacity;
    }
    #jw-hl.jw-hl-on { opacity: 1; }
    #jw-hl.jw-hl-active::after { animation: jw-hl-pulse 1.4s ease-in-out infinite; }
    #jw-hl.jw-hl-ok {
      border-color: rgba(5, 150, 105, 0.95); background: rgba(5, 150, 105, 0.05);
      box-shadow: 0 0 0 4px rgba(5, 150, 105, 0.16), 0 12px 32px rgba(5, 150, 105, 0.16);
    }
    #jw-hl.jw-hl-bad {
      border-color: rgba(8,5,3, 0.9); background: rgba(8,5,3, 0.05);
      box-shadow: 0 0 0 4px rgba(8,5,3, 0.12), 0 12px 32px rgba(8,5,3, 0.12);
    }
    #jw-hl-tag {
      position: absolute; right: 10px; top: -12px; max-width: 70%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
      padding: 3px 9px; border-radius: 0; background: #080503; color: #fafaf9;
      font: 500 10px/16px 'JobWatch Mono', ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.1em; text-transform: uppercase;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18); transition: background-color 200ms cubic-bezier(.33,1,.68,1);
    }
    #jw-hl.jw-hl-ok #jw-hl-tag { background: #047857; color: #fff; }
    #jw-hl.jw-hl-bad #jw-hl-tag { background: #080503; color: #fafaf9; }
    #jw-hl.jw-hl-red {
      border-color: rgba(220, 38, 38, 0.95); background: rgba(220, 38, 38, 0.05);
      box-shadow: 0 0 0 4px rgba(220, 38, 38, 0.16), 0 12px 32px rgba(220, 38, 38, 0.16);
    }
    #jw-hl.jw-hl-red #jw-hl-tag { background: #dc2626; color: #fff; }
    #jw-hl.jw-hl-skip { border-color: rgba(107, 114, 128, 0.7); background: rgba(107, 114, 128, 0.03); box-shadow: 0 0 0 3px rgba(107, 114, 128, 0.12); }
    #jw-hl.jw-hl-skip #jw-hl-tag { background: #6e6a68; color: #fff; }
    /* The check before Submit: a soft breathing glow while a field is read. */
    #jw-hl.jw-hl-check::after { animation: jw-hl-pulse 0.9s ease-in-out infinite; }
    /* A field with a problem: its heading turns amber (needs the person) or red (empty or invalid). One that passed is left alone. */
    .jw-vf-head { transition: color 120ms cubic-bezier(.33,1,.68,1); }
    .jw-vf-head.jw-vf-ok { color: #059669 !important; } .jw-vf-head.jw-vf-person { color: #5e534a !important; } .jw-vf-head.jw-vf-bad { color: #dc2626 !important; }
    @media (prefers-reduced-motion: reduce) { #jw-hl.jw-hl-check::after { animation: none !important; } }
    @keyframes jw-hl-pulse { 0%, 100% { opacity: 0; } 50% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) {
      #jw-hl::after { animation: none !important; }
    }
  `;
  const REDUCED = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  // Spring: stiff enough to arrive in about 0.28 s (the site's panel timing,
  // 2026-12-13; it was 0.4 s), damped so it lands softly without overshoot.
  // It travels across the page, so position and size move together.
  const STIFF = 380, DAMP = 2 * Math.sqrt(380) * 1.0;

  let box = null;
  let tag = null;
  let current = null;
  let hideTimer = null;
  let raf = 0, idle = 0, last = 0;
  const pos = { x: 0, y: 0, w: 0, h: 0 };
  const vel = { x: 0, y: 0, w: 0, h: 0 };

  function ensure() {
    if (box && box.isConnected) return true;
    // On <html>: a board that re-renders its <body> would wipe the frame.
    const host = document.documentElement;
    if (!host) return false;
    if (!document.getElementById(STYLE_ID)) {
      const s = document.createElement("style");
      s.id = STYLE_ID;
      s.textContent = CSS_TEXT;
      (document.head || host).appendChild(s);
    }
    box = document.createElement("div");
    box.id = "jw-hl";
    tag = document.createElement("span");
    tag.id = "jw-hl-tag";
    box.appendChild(tag);
    host.appendChild(box);
    return true;
  }

  /** Where the frame should be: document coordinates, so scrolling never moves it. */
  function target(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { x: r.left + window.scrollX - PAD, y: r.top + window.scrollY - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 };
  }
  function paint() {
    box.style.transform = `translate3d(${pos.x.toFixed(2)}px, ${pos.y.toFixed(2)}px, 0)`;
    box.style.width = `${pos.w.toFixed(2)}px`;
    box.style.height = `${pos.h.toFixed(2)}px`;
  }
  function jump(t) { Object.assign(pos, t); vel.x = vel.y = vel.w = vel.h = 0; paint(); }

  /** One display frame: step the spring toward the current field. */
  function tick(now) {
    raf = 0;
    if (!box || !current) return;
    const t = target(current);
    if (!t) { schedule(); return; }
    // A background tab gets no frames worth animating: go straight there.
    if (REDUCED || document.hidden) { jump(t); return settle(); }
    const dt = Math.min(0.034, Math.max(0.001, (now - (last || now)) / 1000)) || 0.016;
    last = now;
    let moving = false;
    for (const k of ["x", "y", "w", "h"]) {
      const a = STIFF * (t[k] - pos[k]) - DAMP * vel[k];
      vel[k] += a * dt;
      pos[k] += vel[k] * dt;
      if (Math.abs(t[k] - pos[k]) > 0.3 || Math.abs(vel[k]) > 2) moving = true;
    }
    if (!moving) { jump(t); return settle(); }
    paint();
    raf = requestAnimationFrame(tick);
  }
  /** Settled: look again a few times a second (the page may shift under it). */
  function settle() {
    last = 0;
    clearTimeout(idle);
    idle = setTimeout(() => {
      const t = current && target(current);
      if (!t) return settle();
      if (Math.abs(t.x - pos.x) + Math.abs(t.y - pos.y) + Math.abs(t.w - pos.w) + Math.abs(t.h - pos.h) > 1) schedule();
      else settle();
    }, 150);
  }
  function schedule() {
    clearTimeout(idle);
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0; last = 0;
    clearTimeout(idle);
  }

  /** Keep the question on screen, gliding only when it is out of view. While
   *  the check before Submit runs it alone moves the page (no jumps from
   *  other passes). */
  function reveal(el) {
    if (window.__jwVerifying) return;
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight;
    if (r.top >= 60 && r.bottom <= vh - 60) return;
    try { el.scrollIntoView({ behavior: REDUCED || document.hidden ? "auto" : "smooth", block: "center" }); } catch (_) { /* old pages */ }
  }

  /** Move the frame to `el` (the whole question block) and start pulsing.
   *  opts.noReveal: the caller scrolls; opts.check: the softer checking glow. */
  function focus(el, text, opts = {}) {
    if (!el || !ensure()) return;
    clearTimeout(hideTimer);
    const first = !current || !box.classList.contains("jw-hl-on");
    current = el;
    if (!opts.noReveal) reveal(el);
    const t = target(el);
    // The first frame appears in place instead of sliding in from the corner.
    if (first && t) jump(t);
    box.classList.remove("jw-hl-ok", "jw-hl-bad", "jw-hl-red", "jw-hl-skip", "jw-hl-check");
    box.classList.add("jw-hl-on", "jw-hl-active");
    if (opts.check) box.classList.add("jw-hl-check");
    tag.textContent = text || "Filling";
    schedule();
  }

  /** Colour the current frame by how the fill went. */
  function mark(ok, text) {
    if (!box || !current) return;
    box.classList.remove("jw-hl-active", "jw-hl-check", "jw-hl-ok", "jw-hl-bad", "jw-hl-red", "jw-hl-skip");
    // ok: true (green), false (amber), or "red" / "skip" from the check before Submit.
    box.classList.add(ok === "red" ? "jw-hl-red" : ok === "skip" ? "jw-hl-skip" : ok ? "jw-hl-ok" : "jw-hl-bad");
    // A miss here is mid-fill: every form retries it (up to 3 passes, then the
    // check before Submit). What truly needs the person is reported at the end,
    // so this never says "Needs you" (Affirm, Veteran Status, 2026-11-12).
    tag.textContent = text || (ok ? "Filled" : "Trying again");
    schedule();
  }

  /** Fade the frame out (after `delay` ms) and forget the current field. */
  function hide(delay = 350) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      stop();
      current = null;
      if (box) box.classList.remove("jw-hl-on", "jw-hl-active", "jw-hl-ok", "jw-hl-bad", "jw-hl-red", "jw-hl-skip", "jw-hl-check");
    }, delay);
  }

  // ── Gliding down the page ──────────────────────────────────────────────
  const wait = (ms) => (window.__jwWait ? window.__jwWait(ms) : new Promise((r) => setTimeout(r, ms)));
  // A check nobody watches (runCheck's quiet): no smooth scroll and no waiting for it.
  let QUIET = false;
  /** Wait until the page stops scrolling (a smooth scroll takes ~0.3-0.6 s). */
  async function settled(maxMs = 900) {
    if (REDUCED || document.hidden || QUIET) return;
    const t0 = Date.now();
    let last = window.scrollY, still = 0;
    while (Date.now() - t0 < maxMs) {
      await wait(32);
      if (Math.abs(window.scrollY - last) < 0.5) { if (++still >= 2) return; } else { still = 0; last = window.scrollY; }
    }
  }
  /** Bring `el` to the middle of the screen with one smooth scroll, only when
   *  it is not comfortably in view already, and never upward for a field that
   *  is on screen: walked top to bottom, the page only ever moves down. */
  async function glide(el, { force = false } = {}) {
    if (!el || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const inView = r.top >= 56 && r.bottom <= vh * 0.9;
    if (!force && inView) return;
    const mid = r.top + Math.min(r.height, vh * 0.6) / 2;
    if (!force && r.top >= 0 && r.bottom <= vh && mid < vh / 2) return; // on screen and above the middle: no scroll back up
    try { el.scrollIntoView({ behavior: REDUCED || document.hidden || QUIET ? "auto" : "smooth", block: r.height > vh * 0.8 ? "start" : "center" }); } catch (_) { el.scrollIntoView(); }
    await settled();
  }

  // ── The agent cursor (Ashby and Greenhouse, 2026-12-27) ─────────────────
  // A pointer, like an agent driving the browser (runnsmart.com's hero cursor), that glides to the field
  // being filled, follows the text as it is typed and ripples on each click.
  // It only watches: the fill code is unchanged. It reads the same events the
  // page sees (input and click, dispatched by the MAIN-world helpers), so
  // every control the helpers touch moves it. Pointer events pass through.
  // Other boards keep the outline alone until they get it too.
  const CURSOR_ON = /(^|\.)ashbyhq\.com$|(^|\.)greenhouse\.io$/i.test(location.hostname);
  // The look is runnsmart.com's hero cursor (the owner, 2026-12-27): a blue gradient arrow with a white edge and a
  // soft blue glow, and a blue ring where it clicks. No label. On these boards the outline frame is hidden.
  const CURSOR_CSS = `
    #jw-hl { display: none !important; }
    #jw-cur { position: absolute; top: 0; left: 0; z-index: 2147483647; pointer-events: none; opacity: 0;
      width: 28px; height: 28px; margin: -3px 0 0 -3px;
      transition: opacity 180ms cubic-bezier(.33,1,.68,1); will-change: transform, opacity; }
    #jw-cur.jw-cur-on { opacity: 1; }
    #jw-cur svg { display: block; overflow: visible; width: 28px; height: 28px; transform-origin: 3px 3px;
      filter: drop-shadow(0 0 .6px #5f7fe3) drop-shadow(0 0 3px rgba(134,160,238,.85)) drop-shadow(0 2px 4px rgba(28,29,31,.18));
      transition: transform 120ms cubic-bezier(.33,1,.68,1); }
    #jw-cur.jw-cur-press svg { transform: scale(0.86); }
    .jw-cur-ripple { position: absolute; z-index: 2147483646; pointer-events: none; width: 34px; height: 34px;
      margin: -17px 0 0 -17px; border-radius: 999px; border: 2px solid #86a0ee; background: rgba(188,203,255,.25);
      box-shadow: 0 0 10px rgba(134,160,238,.6); animation: jw-cur-ripple 450ms cubic-bezier(.33,1,.68,1) forwards; }
    /* The tab's inner wall while JobWatch drives it (2026-12-27): a soft blue haze along every edge, breathing slowly. */
    #jw-haze { position: fixed; inset: 0; z-index: 2147483645; pointer-events: none; opacity: 0;
      transition: opacity 400ms cubic-bezier(.33,1,.68,1);
      box-shadow: inset 0 0 0 1.5px rgba(134,160,238,.55), inset 0 0 18px 2px rgba(134,160,238,.35), inset 0 0 70px 10px rgba(95,127,227,.14); }
    #jw-haze.jw-haze-on { opacity: 1; animation: jw-haze 3.2s ease-in-out infinite; }
    @keyframes jw-haze { 0%, 100% { opacity: .75; } 50% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { #jw-haze.jw-haze-on { animation: none; } }
    @keyframes jw-cur-ripple { from { transform: scale(0.4); opacity: 1; } to { transform: scale(1.35); opacity: 0; } }
  `;

  // Motion (2026-12-27, "perfectly smooth and seamless"): a long move is one eased arc, like a hand moving a mouse
  // (ease in-out, a slight bow, 0.3 to 0.6 s by distance); a short one (the end of the text while typing) is a soft
  // follow that never stops dead. A new target while an arc is under way bends the same arc toward it, so the pointer
  // never restarts or jerks. Everything is in page coordinates: a scroll carries it with the form.
  let cur = null, curRaf = 0, curLast = 0, curAim = null, curLive = false, pressTimer = 0;
  const cpos = { x: 0, y: 0 };
  let arc = null; // { from, to, bow, t0, dur }
  let arrivals = [];
  const still = () => REDUCED || document.hidden;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  function curEnsure() {
    if (cur && cur.isConnected) return true;
    const host = document.documentElement;
    if (!host) return false;
    if (!document.getElementById("jw-cur-style")) {
      const s = document.createElement("style");
      s.id = "jw-cur-style";
      s.textContent = CURSOR_CSS;
      (document.head || host).appendChild(s);
    }
    cur = document.createElement("div");
    cur.id = "jw-cur";
    if (!document.getElementById("jw-haze")) { const hz = document.createElement("div"); hz.id = "jw-haze"; host.appendChild(hz); }
    cur.innerHTML = '<svg viewBox="0 0 28 28" aria-hidden="true"><defs><linearGradient id="jw-cur-fill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#86a0ee"/><stop offset="1" stop-color="#5f7fe3"/></linearGradient></defs><path d="M3.2 2.6c-.5-.2-1 .3-.8.8l7.6 20.3c.2.6 1.1.6 1.3 0l2.9-8.2c.1-.3.3-.5.6-.6l8.2-2.9c.6-.2.6-1.1 0-1.3L3.2 2.6Z" fill="url(#jw-cur-fill)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    host.appendChild(cur);
    return true;
  }
  function curPaint() { cur.style.transform = `translate3d(${cpos.x.toFixed(2)}px, ${cpos.y.toFixed(2)}px, 0)`; }
  function arrived() { const w = arrivals; arrivals = []; w.forEach((f) => { try { f(); } catch (_) { /* a listener */ } }); }
  function curTick(now) {
    curRaf = 0;
    if (!cur || !curAim) return;
    if (still()) { Object.assign(cpos, curAim); arc = null; curPaint(); arrived(); return; }
    const dt = Math.min(0.05, Math.max(0.001, (now - (curLast || now)) / 1000)) || 0.016;
    curLast = now;
    if (arc) {
      const t = Math.min(1, (now - arc.t0) / arc.dur), e = ease(t);
      const { from, to, bow } = arc;
      // A quadratic curve through a point pushed off the straight line by `bow`.
      const mx = (from.x + to.x) / 2 + bow.x, my = (from.y + to.y) / 2 + bow.y;
      const u = 1 - e;
      cpos.x = u * u * from.x + 2 * u * e * mx + e * e * to.x;
      cpos.y = u * u * from.y + 2 * u * e * my + e * e * to.y;
      if (t >= 1) { arc = null; Object.assign(cpos, curAim); }
    } else {
      const k = 1 - Math.exp(-dt * 20); // the follow: about 0.15 s to close most of a gap, at any frame rate
      cpos.x += (curAim.x - cpos.x) * k;
      cpos.y += (curAim.y - cpos.y) * k;
    }
    curPaint();
    if (!arc && Math.abs(curAim.x - cpos.x) < 0.4 && Math.abs(curAim.y - cpos.y) < 0.4) {
      Object.assign(cpos, curAim); curPaint(); curLast = 0; arrived(); return;
    }
    curRaf = requestAnimationFrame(curTick);
  }
  /** Send the pointer to a page point (viewport coordinates). */
  function curTo(vx, vy) {
    if (!CURSOR_ON || !curEnsure()) return;
    const p = { x: vx + window.scrollX, y: vy + window.scrollY };
    if (!cur.classList.contains("jw-cur-on")) {
      // Enter from a little up and to the left of the first field, not from the page corner.
      Object.assign(cpos, still() ? p : { x: p.x - 120, y: p.y - 70 }); curPaint();
      cur.classList.add("jw-cur-on");
    }
    curAim = p;
    const dx = p.x - cpos.x, dy = p.y - cpos.y, dist = Math.hypot(dx, dy);
    if (arc) {
      // Under way: the same arc, bent toward the new point (no restart).
      arc.to = p;
    } else if (dist > 48 && !still()) {
      const side = dx >= 0 ? 1 : -1;
      const bow = { x: -dy / dist * Math.min(40, dist * 0.12) * side, y: dx / dist * Math.min(40, dist * 0.12) * side };
      arc = { from: { ...cpos }, to: p, bow, t0: performance.now(), dur: Math.max(300, Math.min(600, 220 + dist * 0.45)) };
    }
    if (!curRaf) curRaf = requestAnimationFrame(curTick);
  }
  /** Resolves when the pointer has reached its point (at once in a hidden tab, or after maxMs at most). */
  function arrive(maxMs = 650) {
    if (!CURSOR_ON || !curLive || still() || !cur || (!arc && curAim && Math.hypot(curAim.x - cpos.x, curAim.y - cpos.y) < 1)) return Promise.resolve();
    return new Promise((res) => { const t = setTimeout(res, maxMs); arrivals.push(() => { clearTimeout(t); res(); }); });
  }
  /** Where the pointer goes when a question starts: its box when it has one to type in (the typing then pulls it along
   *  the text); for a choice (Yes / No, radios, checkboxes) the question's title, since which option is not known yet:
   *  the helper's click on the chosen option then moves it there with a ripple. (It went to the first button, "Yes",
   *  and then jumped to "No", 2026-12-27.) */
  const seen = (c) => { const r = c.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
  function controlIn(el) {
    if (!el) return null;
    if (el.matches?.("input, textarea, select, button, [role=combobox]")) return el;
    const box = [...el.querySelectorAll("input[type=text], input[type=email], input[type=tel], input[type=url], input[type=number], input:not([type]), textarea, select, [role=combobox]")].find(seen);
    if (box) return box;
    const title = [...el.querySelectorAll(".ashby-application-form-question-title, legend, label, h3, h4")].find(seen);
    return title || [...el.querySelectorAll("button, input:not([type=hidden]):not([type=file])")].find(seen) || null;
  }
  const nrmT = (x) => String(x || "").replace(/\s+/g, " ").trim().toLowerCase();
  /** The option in a question that shows `want` ("No", "F-1 OPT"): where the click is about to land. */
  function optionIn(el, want) {
    const w = nrmT(want);
    if (!el || !w) return null;
    const opts = [...el.querySelectorAll("button, label, [role=option], [role=radio], [role=checkbox]")].filter(seen);
    return opts.find((o) => nrmT(o.textContent) === w) || opts.find((o) => nrmT(o.textContent).startsWith(w) && w.length >= 2) || null;
  }
  function curToEl(el, want) {
    const c = optionIn(el, want) || controlIn(el) || el;
    const r = c.getBoundingClientRect();
    if (!r.width && !r.height) return;
    curTo(r.left + Math.min(28, r.width / 2), r.top + Math.min(r.height / 2, 22));
  }
  // Text width, for keeping the pointer at the end of what has been typed.
  let measureCtx = null;
  function textWidth(node, text) {
    try {
      measureCtx = measureCtx || document.createElement("canvas").getContext("2d");
      const cs = getComputedStyle(node);
      measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      return measureCtx.measureText(text).width;
    } catch (_) { return text.length * 7; }
  }
  function onInput(e) {
    const n = e.target;
    if (!curLive || !n || !(n.tagName === "INPUT" || n.tagName === "TEXTAREA") || n.type === "file" || n.type === "checkbox" || n.type === "radio") return;
    const r = n.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const cs = getComputedStyle(n);
    const padL = parseFloat(cs.paddingLeft) || 8, padR = parseFloat(cs.paddingRight) || 8, padT = parseFloat(cs.paddingTop) || 6;
    const inner = Math.max(20, r.width - padL - padR);
    const w = textWidth(n, String(n.value || ""));
    let x, y;
    if (n.tagName === "TEXTAREA") {
      const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 14) * 1.4;
      const line = Math.floor(w / inner);
      x = r.left + padL + (w % inner);
      y = Math.min(r.bottom - 8, r.top + padT + line * lh + lh * 0.6);
    } else {
      x = r.left + padL + Math.min(w, inner);
      y = r.top + r.height / 2;
    }
    curTo(x + 2, y + 2);
  }
  // Held on the Submit button (auto-apply, 2026-12-27): the check before Submit ends there, and the press comes
  // later (content/submit-flow.js). The pointer and the haze hid after 0.6 s, so the card said "Checking…" with no
  // pointer, and the press looked like it had happened already. Now they stay on the button until it is clicked
  // (by the flow or the person), then the ring, then they fade. Two minutes at most.
  let curHold = null, holdTimer = 0;
  function hold(btn) {
    if (!CURSOR_ON || !btn) return;
    curHold = btn;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(release, 120000);
  }
  function release(delay = 0) {
    clearTimeout(holdTimer);
    const done = () => { curHold = null; curHide(); };
    if (delay) holdTimer = setTimeout(done, delay); else done();
  }
  let lastClick = { at: 0, label: null };
  function onClick(e) {
    if (curLive && curHold && e.target && (e.target === curHold || curHold.contains(e.target))) {
      // The held Submit is pressed: the pointer presses it (already there), then fades.
      const r = curHold.getBoundingClientRect();
      if (!e.isTrusted && r.width) {
        const x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2;
        if (!curAim || Math.hypot(curAim.x - (x + window.scrollX), curAim.y - (y + window.scrollY)) > 30) curTo(x, y);
        arrive(700).then(() => ripple());
      }
      release(900);
      return;
    }
    if (!curLive || e.isTrusted) return; // a person's own click: their real mouse is already there
    // A click on an option's <label> makes the browser click its radio too: one click, one ripple.
    if (Date.now() - lastClick.at < 160 && lastClick.label && lastClick.label.control === e.target) return;
    lastClick = { at: Date.now(), label: e.target?.closest?.("label") || null };
    const t = e.target;
    if (!t || !t.getBoundingClientRect || t === document.body || t === document.documentElement) return;
    const r = t.getBoundingClientRect();
    if (!r.width || !r.height || r.width > window.innerWidth * 0.9) return;
    const x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2;
    // Already on its way there (the question named its answer): keep the arc, press where it lands.
    const near = curAim && Math.hypot(curAim.x - (x + window.scrollX), curAim.y - (y + window.scrollY)) < 30;
    if (!near) curTo(x, y);
    if (still()) return;
    arrive(700).then(ripple);
  }
  function ripple() {
      if (!cur || !curLive || !curAim) return;
      cur.classList.add("jw-cur-press");
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => cur && cur.classList.remove("jw-cur-press"), 140);
      const ring = document.createElement("div");
      ring.className = "jw-cur-ripple";
      ring.style.left = `${curAim.x}px`;
      ring.style.top = `${curAim.y}px`;
      document.documentElement.appendChild(ring);
      setTimeout(() => ring.remove(), 460);
  }
  function curShow(el, want) {
    if (!CURSOR_ON) return;
    if (!curLive) {
      curLive = true;
      document.addEventListener("input", onInput, true);
      document.addEventListener("click", onClick, true);
    }
    curToEl(el, want);
    document.getElementById("jw-haze")?.classList.add("jw-haze-on");
  }
  function curHide() {
    if (!curLive) return;
    curLive = false;
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("click", onClick, true);
    if (curRaf) cancelAnimationFrame(curRaf);
    curRaf = 0; curLast = 0; arc = null; arrived();
    if (cur) cur.classList.remove("jw-cur-on", "jw-cur-press");
    document.getElementById("jw-haze")?.classList.remove("jw-haze-on");
  }
  {
    // Hook the outline's moves: wherever it goes, the pointer goes.
    const f0 = focus, h0 = hide;
    let curHideTimer = 0;
    // opts.answer: what is about to be chosen ("No", "F-1 OPT"), so the pointer heads for that option at once.
    focus = function (el, text, opts) { clearTimeout(curHideTimer); f0(el, text, opts); if (el) curShow(el, opts?.answer); };
    hide = function (delay = 350) { h0(delay); clearTimeout(curHideTimer); if (!curHold) curHideTimer = setTimeout(curHide, delay); };
  }

  window.__jwHL = { focus, mark, hide, glide, settled, arrive, hold, release, cursorOn: CURSOR_ON };

  // ── The check before Submit ─────────────────────────────────────────────
  // One pass, top to bottom (2026-12-05). After the fill, the old checks
  // jumped to the top, then to each problem in answer order, then to each AI
  // rescue, then to the review's fixes. This walks every field in page order
  // instead: glides it to the middle, frames it with a soft glow, reads back
  // what it holds (no focus, nothing typed), and compares it to the answer
  // that was meant to go in. Wrong or empty: filled again right there (the
  // only time a field is focused, blurred after), then the AI for a required
  // one still empty or flagged. Marked green (right), amber (needs the
  // person) or red (required and empty, or the form says it is invalid).
  // Ends on the Submit button. Nothing else scrolls the page meanwhile
  // (window.__jwVerifying, and data-jw-verifying on <html> for the page-world
  // helpers).
  //
  // items: [{
  //   block            the whole question (label + control), framed and scrolled to
  //   label            shown on the frame and the card
  //   required         empty is red (else it is simply left)
  //   want             the intended answer (string | string[]), or null: any value will do
  //   kind             "text" | "choice" | "tel" | "date" | "file" | ... (how to compare)
  //   read()           -> { filled, text }  (default: __jwVerify.read(block))
  //   error()          -> the form's own complaint about the field, or ""
  //   fill()           -> { ok }  put the intended answer back
  //   rescue(error)    -> { ok, why }  the AI, for a required field still empty or flagged
  //   person           parked for the person (amber unless it reads right after the AI)
  //   onResult(state, note)
  // }]
  // say(text): the card's progress line. submit(): the Submit button (or a
  // step's Next / Save and Continue, with submitLabel "Ready to continue").
  const nrm = (v) => String(v ?? "").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9@+.'/ ]+/g, " ").replace(/\s+/g, " ").trim();
  const PLACEHOLDER = /^(select|choose|please select|select an option|select\.\.\.|--|—|-)\b/i;
  const textOf = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
  function choiceText(i) {
    const lab = (i.id && document.querySelector(`label[for="${CSS.escape(i.id)}"]`)) || i.closest("label");
    return textOf(lab) || i.getAttribute("aria-label") || i.value || "on";
  }
  /** What one control or question block shows now, without touching it. */
  function read(target) {
    const roots = (Array.isArray(target) ? target : [target]).filter(Boolean);
    const out = [];
    let filled = false;
    const seen = new Set();
    const push = (t) => { const v = String(t || "").trim(); if (v && !seen.has(v)) { seen.add(v); out.push(v); } filled = filled || !!v; };
    for (const root of roots) {
      const one = root.matches?.("input, select, textarea");
      const all = one ? [root] : [...root.querySelectorAll("input, select, textarea")];
      // Picked values of react-select / Greenhouse pickers, and pressed yes/no buttons.
      const ctl = one ? root.closest("[class*='select__control'], [class*='-control']") : root;
      for (const v of ctl?.querySelectorAll?.("[class*='single-value'], [class*='singleValue'], [class*='multi-value__label'], [class*='multiValue'] [class*='label']") || []) push(textOf(v));
      if (!one) for (const b of root.querySelectorAll("button[aria-pressed=true], [role=radio][aria-checked=true], [role=option][aria-selected=true]")) push(textOf(b));
      for (const el of all) {
        const t = (el.type || "").toLowerCase();
        if (["hidden", "submit", "button", "image", "reset", "password"].includes(t)) continue;
        if (t === "radio" || t === "checkbox") { if (el.checked) push(choiceText(el)); continue; }
        if (t === "file") { if (el.files?.length) push(el.files[0].name); continue; }
        if (el.tagName === "SELECT") { const o = el.options[el.selectedIndex]; if (el.value && o && !PLACEHOLDER.test(textOf(o))) push(textOf(o)); continue; }
        // A picker's search box holds typing, not the choice.
        if (/select__input/.test(el.className || "") || (el.getAttribute("role") === "combobox" && el.closest("[class*='select__control']"))) continue;
        if (String(el.value || "").trim()) push(el.value);
      }
      // An upload shown by its file name (the input itself is gone or empty).
      if (!filled && !one) {
        const f = root.querySelector("[class*='file-name' i], [class*='filename' i], [data-testid*='file-name'], .chosen, [class*='fileName']");
        if (f && textOf(f)) push(textOf(f));
        else if (root.querySelector("input[type=file], [class*='file' i]")) {
          const name = (textOf(root).match(/[\w ().,'-]{1,120}\.(pdf|docx?|txt|rtf|odt)\b/i) || [])[0];
          if (name) push(name.trim());
        }
      }
    }
    return { filled, text: out.join("; ") };
  }
  /** Does `got` hold the intended answer? Lenient where boards reword their
   *  options ("Yes" -> "Yes, I am authorized"), strict about digits. */
  function same(want, got, kind = "") {
    if (want == null || want === "") return true;
    if (Array.isArray(want)) return want.filter((w) => w != null && w !== "").every((w) => same(w, got, kind));
    if (typeof want === "boolean" || /^(true|false)$/i.test(String(want))) want = String(want).toLowerCase() === "true" ? "Yes" : "No";
    const w = nrm(want), g = nrm(got);
    if (!w) return true;
    if (!g) return false;
    // Numbers first: "5109356846+1" contains "5109356846" and is still wrong.
    const dw = String(want).replace(/\D/g, ""), dg = String(got).replace(/\D/g, "");
    if (/tel|phone|number/.test(kind) || /^[\d\s()+.-]{7,}$/.test(String(want))) return !!dw && (dg === dw || dg === `1${dw}` || dw === `1${dg}`) && !/.\+/.test(String(got).trim());
    if (w === g || g.includes(w) || (kind !== "text" && w.includes(g))) return true;
    if (w.length > 120) return g.includes(w.slice(0, 60));
    if (kind === "text") return false;
    // Pickers and places: most of the words ("San Francisco, CA" -> "San Francisco, California, United States").
    const words = w.split(" ").filter((x) => x.length > 1);
    const hit = words.filter((x) => g.split(" ").includes(x)).length;
    return words.length > 0 && hit / words.length >= 0.6;
  }

  // The field's own heading takes the colour of its result (2026-12-05: a
  // round tick sat on top of the first letter of the label).
  let ticks = [];
  function headingOf(block) {
    if (!block?.isConnected) return null;
    const own = (e) => (e.textContent || "").trim() && !e.querySelector("input, select, textarea")
      && !(e.htmlFor && document.getElementById(e.htmlFor)?.matches?.("input[type=radio], input[type=checkbox]"));
    if (block.matches?.("label, legend") && own(block)) return block;
    return [...block.querySelectorAll("legend, label, [class*='question-title'], [data-automation-id*=label i], h3, h4")].find(own) || null;
  }
  function tickOn(el, state) {
    // A field that passed is left as the board drew it: the card's "Checking
    // 3 of 7" and the moving frame already show progress. Only one that needs
    // the person (amber) or is empty or invalid (red) keeps a mark.
    if (state === "ok") return;
    const h = headingOf(el);
    if (!h) return;
    h.classList.remove("jw-vf-ok", "jw-vf-person", "jw-vf-bad");
    h.classList.add("jw-vf-head", `jw-vf-${state}`);
    if (!ticks.includes(h)) ticks.push(h);
  }
  function clearTicks(delay = 2500) {
    const old = ticks; ticks = [];
    setTimeout(() => old.forEach((h) => { h.classList.remove("jw-vf-ok", "jw-vf-person", "jw-vf-bad"); setTimeout(() => h.classList.remove("jw-vf-head"), 300); }), delay);
  }
  /** A fix typed into a field: give the focus back so nothing is left open. */
  function letGo(block) {
    const a = document.activeElement;
    if (a && a !== document.body && (!block || block.contains(a) || a.closest?.("[role=listbox]"))) { try { a.blur(); } catch (_) { /* gone */ } }
  }

  // quiet: the check without its animation (the smooth scroll to each field, the wait for the frame to land, the
  // pauses that set its pace). A hidden tab always ran it that way. A Workday auto-apply tab is never hidden to
  // the page (focus emulation, in a minimized window), so every field cost about 0.45 s of animation nobody saw:
  // 46 s of a 5-minute form (74 fields, 2026-12-29). What is read, fixed and reported is the same either way.
  async function runCheck({ items = [], say = () => {}, submit = null, maxRescues = 8, submitLabel = "Ready to submit", holdAtSubmit = false, quiet: unwatched = false } = {}) {
    if (!ensure()) return [];
    // Page order, top to bottom, whatever order the answers came in.
    const list = items.filter((i) => i.block?.isConnected).sort((a, b) => (a.block === b.block ? 0 : a.block.compareDocumentPosition(b.block) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const results = [];
    const quiet = !!unwatched || document.hidden;
    QUIET = quiet;
    const pause = (ms) => (quiet ? Promise.resolve() : wait(ms));
    // After a fix or an AI answer the page needs a moment to take it before it is read again: kept when the
    // check is only unwatched (in a hidden tab the read that follows is slow enough, as before).
    const settle = (ms) => (document.hidden ? Promise.resolve() : wait(ms));
    let rescues = 0;
    const reqTotal = list.filter((i) => i.required).length;
    let reqOk = 0;
    if (reqTotal) { try { window.__jwNotify?.progress?.({ checked: 0, checkTotal: reqTotal }); } catch (_) { /* no card */ } }
    window.__jwVerifying = true;
    document.documentElement.setAttribute("data-jw-verifying", "1");
    try {
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        if (!it.block.isConnected) continue;
        const name = String(it.label || "this field").replace(/\s+/g, " ").slice(0, 70);
        say(`Checking ${i + 1} of ${list.length}: ${name}`);
        await glide(it.block);
        focus(it.block, `Checking: ${name}`, { noReveal: true, check: true });
        // Let the frame land on this question before reading it, so the
        // outline and its "Checking" tag always agree (at most ~320 ms).
        if (!quiet) { const until = Date.now() + 320; while (raf && Date.now() < until) await wait(16); }
        await pause(40);
        const readNow = async () => { try { return (await (it.read ? it.read() : read(it.block))) || { filled: false, text: "" }; } catch (_) { return { filled: false, text: "" }; } };
        const errNow = async () => { try { return String((it.error && (await it.error())) || ""); } catch (_) { return ""; } };
        const judge = async () => {
          const v = await readNow();
          const err = await errNow();
          if (err) return { st: "error", v, err };
          // Optional and empty: fine, unless an answer was meant to go in.
          if (!v.filled) return { st: it.required ? "empty" : it.fill && it.want != null ? "missing" : "blank", v };
          if (it.want != null && !same(it.want, v.text, it.kind)) return { st: "wrong", v };
          return { st: "ok", v };
        };
        let j = await judge();
        let note = "";
        let touched = false;
        // Wrong, empty or flagged, and an answer to put back: fill it again here.
        if (["wrong", "empty", "error", "missing"].includes(j.st) && it.fill) {
          focus(it.block, `Fixing: ${name}`, { noReveal: true });
          let r = null;
          for (let k = 0; k < 2 && j.st !== "ok"; k++) {
            r = await Promise.resolve(it.fill()).catch((e) => ({ ok: false, error: e.message }));
            letGo(it.block);
            await settle(180);
            j = await judge();
            // The board shows the option in its own words: the fill took.
            if (j.st === "wrong" && r?.ok) j = { ...j, st: "ok" };
            if (j.st === "ok" || !r?.ok) break;
          }
          touched = true;
          if (j.st !== "ok") note = r?.error ? `could not be filled again: ${r.error}` : "";
        }
        // Still empty or flagged (or parked for the person): the AI, right here.
        if ((j.st === "empty" || j.st === "error" || it.person || it.askAi) && it.rescue && rescues < maxRescues) {
          rescues++;
          focus(it.block, `Asking AI: ${name}`, { noReveal: true });
          say(`Checking ${i + 1} of ${list.length}: asking AI about ${name}`);
          const r = await Promise.resolve(it.rescue(j.err || "")).catch((e) => ({ ok: false, why: e.message }));
          letGo(it.block);
          await settle(200);
          j = await judge();
          if (r?.ok && (j.st === "wrong" || j.st === "blank")) j = { ...j, st: "ok" };
          if (r?.ok && it.person) it.person = false;
          if (!r?.ok && r?.why) note = `AI: ${r.why}`;
          touched = true;
        }
        // Parked for the person and not settled by the AI: amber, even when empty.
        const state = j.st === "ok" ? (it.person ? "person" : "ok")
          : it.person ? "person"
          : j.st === "blank" ? "skip"
          : j.st === "wrong" || j.st === "missing" ? "person"
          : "bad"; // required and empty, or the form says it is invalid
        if (state === "ok") { mark(true, touched ? "\u2713 Fixed" : "\u2713 Looks right"); tickOn(it.block, "ok"); }
        else if (state === "skip") mark("skip", "Optional, left empty");
        else if (state === "person") { mark(false, "Needs you"); tickOn(it.block, "person"); }
        else { mark("red", j.st === "error" ? "Invalid" : "Required, empty"); tickOn(it.block, "bad"); }
        if (!note && j.err) note = j.err;
        results.push({ item: it, state, note, text: j.v?.text || "" });
        // The card's bar turns green as each required field is confirmed.
        if (it.required) { if (state === "ok") reqOk++; try { window.__jwNotify?.progress?.({ checked: reqOk, checkTotal: reqTotal }); } catch (_) { /* card gone */ } }
        try { it.onResult?.(state, note); } catch (_) { /* the board's bookkeeping */ }
        // Calm, even pace: a quick look at a field that was right, longer where something happened.
        await pause(state === "ok" && !touched ? 70 : 220);
      }
      // End on the Submit button.
      const btn = typeof submit === "function" ? submit() : submit;
      if (btn) {
        say(`Checked ${list.length} field${list.length === 1 ? "" : "s"}. ${submitLabel}.`);
        await glide(btn, { force: true });
        focus(btn, submitLabel, { noReveal: true, check: true });
        await pause(300);
        mark(true, submitLabel);
        await pause(350);
        if (holdAtSubmit) window.__jwHL.hold(btn); // auto-apply presses it next: the pointer waits on it
      }
    } finally {
      QUIET = false;
      hide(600);
      clearTicks();
      window.__jwVerifying = false;
      document.documentElement.removeAttribute("data-jw-verifying");
    }
    return results;
  }

  window.__jwVerify = { run: runCheck, read, same };
})();
