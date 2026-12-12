// review.js — "Review first": the window that shows the person their application before anything is filled.
//
// The card's second button (content/notify.js launcher, "Review first") computes the application as Auto apply does
// and then opens this window over the form instead of filling it. It shows:
//   - the resume that will be uploaded, drawn as it reads (the job's tailored resume), with a box to tell the AI
//     what to change ("drop the Kafka bullet", "lead with the payments work") and a link to the PDF itself;
//   - every box JobWatch will fill, with its answer. A written answer or a choice can be changed by hand (a choice
//     from the form's own options), or by a few words to the AI ("shorter", "say it was LinkedIn"). Questions left
//     for the person come first, to answer here. Boxes that cannot be changed here are shown as they will go in.
//     Every answer that can be changed by hand can be changed by a word to the AI too, the Profile's own (name,
//     links, work authorization, the voluntary questions) included: the person says what it should be and reads
//     it before approving (2026-12-12).
// Nothing is filled until the person presses Approve; then the form is filled with exactly what the window showed.
//
//   const r = await __jwApprove.open({ pkg, job: { title, company }, key: "name" | "path", board: "Greenhouse", also? })
//     also: [{ label, value, hint? }]  what the board's own script does on the page beside the computed answers (the
//           consent boxes it ticks, the work history it copies from the resume): shown, not changed here
//     later: (fill) => bool  an answer for a box the form does not show now (a follow-up question): listed apart,
//           not changed here; it goes in only if the form shows the box
//     -> null (closed: nothing happens)
//     -> { edited, aiRevised, answered, cleared, resumeRevised }   and pkg is changed in place:
//          fills[i].value | values   the approved answer; fills[i].source = "you" | "ai-revised" when it was changed
//          fills                     + one for each open question the person answered (taken out of pkg.review)
//          review                    + a required answer the person emptied (it is left for them on the form)
//          resumeB64, resumeName     the changed resume's PDF, when they changed it
//          reviewed                  the same counts, for the record of the application
//
// pkg is a computed application asked for with review: true (functions prepare*Application + lib/apply/reviewInfo.cjs:
// each choice fill carries its `options`, each open question its `kind` and `options`), with
// pkg.reviewResume = { jobId, resume, contact, revised, fileName, source, externalId } | { error, source, externalId }
// from the background (withReviewResume). The AI's part goes through the background too: REVISE_RESUME, REVISE_ANSWER
// (functions reviseTailoredResume, reviseApplicationAnswer).
//
// Like the card, the window lives in a shadow root on <html>, so the board's CSS never touches it and its text is
// set as text, never as HTML. Shared by content/ashby.js, greenhouse.js and lever.js (listed before them in the
// manifest, same isolated world).
(function () {
  "use strict";
  if (window.__jwApprove) return;

  const send = (msg) => new Promise((res) => {
    try { chrome.runtime.sendMessage(msg, (r) => res(r || { ok: false, error: chrome.runtime.lastError?.message || "no answer from the extension" })); }
    catch (e) { res({ ok: false, error: e.message }); }
  });

  // The site's design, as the card has it (content/notify.js): the warm off-white panel, ink text, a 10% ink
  // hairline, square corners, JetBrains Mono tags, black pill buttons. The resume is drawn on white, in a serif.
  const CSS = `
    :host { all: initial; }
    [hidden] { display: none !important; }
    .veil { position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center; justify-content: center; padding: 16px; box-sizing: border-box;
      background: rgba(8,5,3,.45); font-family: 'JobWatch Sans', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif; opacity: 0; transition: opacity .2s ease; }
    .veil.on { opacity: 1; }
    .win { width: min(1180px, 100%); height: min(880px, 100%); display: flex; flex-direction: column; overflow: hidden; background: #fafaf9; color: #080503;
      border: 1px solid rgba(8,5,3,.1); box-shadow: 0 25px 50px -12px rgba(0,0,0,.35); line-height: 1.4; text-align: left; letter-spacing: normal; -webkit-font-smoothing: antialiased;
      transform: translateY(12px); transition: transform .3s cubic-bezier(.22,1,.36,1); }
    .veil.on .win { transform: none; }
    .win * { box-sizing: border-box; }
    .head { display: flex; align-items: center; gap: 12px; padding: 16px 20px; border-bottom: 1px solid rgba(8,5,3,.1); }
    .logo { width: 28px; height: 28px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 500; }
    .logo img { width: 100%; height: 100%; display: block; }
    .titles { flex: 1; min-width: 0; }
    .title { margin: 0; font-size: 19px; font-weight: 400; letter-spacing: -0.025em; }
    .sub { margin: 2px 0 0; font-size: 13px; color: #5e534a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .x { border: 0; background: transparent; color: #9a918a; cursor: pointer; padding: 6px; border-radius: 999px; display: flex; }
    .x:hover { color: #080503; background: rgba(8,5,3,.05); }
    .x svg { width: 18px; height: 18px; }
    .cols { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); }
    .col { min-height: 0; min-width: 0; display: flex; flex-direction: column; }
    .col + .col { border-left: 1px solid rgba(8,5,3,.1); }
    .colhead { display: flex; align-items: center; gap: 8px; min-height: 46px; padding: 8px 20px; border-bottom: 1px solid rgba(8,5,3,.06); }
    .eyebrow { flex: 1; font-family: 'JobWatch Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; line-height: 16px; text-transform: uppercase; letter-spacing: .08em; color: #5e534a; }
    .tag { display: inline-flex; align-items: center; font-family: 'JobWatch Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; line-height: 16px;
      padding: 2px 8px; border: 1px solid rgba(8,5,3,.1); color: #080503; white-space: nowrap; }
    .tag.ok { border-color: rgba(5,150,105,.25); color: #047857; }
    .tag.warn { border-color: rgba(8,5,3,.25); background: rgba(8,5,3,.04); }
    .tag.quiet { color: #5e534a; }
    .scroll { flex: 1; min-height: 0; overflow: auto; padding: 16px 20px; }
    .paper { background: #fff; border: 1px solid rgba(8,5,3,.1); padding: 28px 32px; font-family: Georgia, 'Times New Roman', Times, serif; font-size: 12.5px; line-height: 1.45; color: #1f1a17; }
    .paper.busy { opacity: .45; transition: opacity .2s ease; }
    .paper p { margin: 0; }
    .paper .name { text-align: center; font-size: 19px; font-weight: 700; color: #080503; }
    .paper .contact { text-align: center; font-size: 11px; color: #5e534a; margin-top: 2px; word-break: break-word; }
    .paper h4 { margin: 14px 0 4px; padding-bottom: 2px; font-size: 11.5px; font-weight: 400; text-transform: uppercase; letter-spacing: .08em; color: #1f1a17; border-bottom: 1px solid #9a918a; }
    .paper strong { font-weight: 700; color: #080503; }
    .paper .line { display: flex; justify-content: space-between; gap: 12px; }
    .paper .line > :last-child { white-space: nowrap; flex-shrink: 0; }
    .paper .it { font-style: italic; }
    .paper ul { margin: 2px 0 8px; padding-left: 18px; }
    .paper li { margin: 0; }
    .ask { padding: 12px 20px 14px; border-top: 1px solid rgba(8,5,3,.1); }
    .asklabel { margin: 0 0 6px; font-size: 12.5px; font-weight: 500; color: #080503; }
    .askrow { display: flex; gap: 8px; align-items: flex-end; }
    .askrow .in { flex: 1; }
    .in { width: 100%; margin: 0; padding: 8px 10px; border: 1px solid rgba(8,5,3,.2); border-radius: 0; background: #fff; color: #080503;
      font-family: inherit; font-size: 13px; line-height: 1.45; }
    .in:focus { outline: none; border-color: #080503; box-shadow: 0 0 0 3px rgba(8,5,3,.1); }
    .in:disabled { background: rgba(8,5,3,.03); color: #5e534a; }
    textarea.in { resize: vertical; min-height: 38px; }
    select.in { appearance: auto; height: 38px; }
    .btn { min-height: 38px; border: 0; border-radius: 999px; padding: 8px 18px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      font-family: inherit; font-size: 13.5px; font-weight: 500; line-height: 1.25; white-space: nowrap; color: #fafaf9; background: #080503; transition: background-color .2s, opacity .15s; }
    .btn:hover:not(:disabled) { background: rgba(8,5,3,.9); }
    .btn:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(8,5,3,.5); }
    .btn:disabled { opacity: .5; cursor: default; }
    .btn.ghost { background: transparent; color: #080503; box-shadow: inset 0 0 0 1px rgba(8,5,3,.25); }
    .btn.ghost:hover:not(:disabled) { background: rgba(8,5,3,.05); }
    .btn svg { width: 16px; height: 16px; }
    .link { border: 0; background: none; padding: 0; cursor: pointer; font-family: inherit; font-size: 12px; color: #080503; text-decoration: underline; text-underline-offset: 2px; }
    .link:hover { color: #5e534a; }
    .link:disabled { color: #9a918a; cursor: default; text-decoration: none; }
    .say { margin: 8px 0 0; font-size: 12px; line-height: 1.5; color: #5e534a; }
    .say.ok { color: #047857; }
    .say.err { color: #b91c1c; }
    .say .link { margin-left: 6px; }
    .group { margin: 0 0 4px; padding: 6px 0 0; font-family: 'JobWatch Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: #5e534a; }
    .row { padding: 14px 0; border-bottom: 1px solid rgba(8,5,3,.08); }
    .row:last-child { border-bottom: 0; }
    .qline { display: flex; align-items: flex-start; gap: 8px; }
    .q { flex: 1; min-width: 0; margin: 0; font-size: 13px; font-weight: 500; color: #080503; word-break: break-word; }
    .req { color: #b91c1c; margin-left: 2px; }
    .help { margin: 2px 0 0; font-size: 12px; color: #5e534a; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
    .ctl { margin-top: 8px; }
    .opts { display: flex; flex-direction: column; gap: 6px; max-height: 190px; overflow: auto; padding: 8px 10px; border: 1px solid rgba(8,5,3,.2); background: #fff; }
    .opt { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; cursor: pointer; }
    .opt input { margin: 3px 0 0; accent-color: #080503; }
    .ro { padding: 8px 10px; border: 1px dashed rgba(8,5,3,.18); background: rgba(8,5,3,.025); font-size: 13px; color: #080503; white-space: pre-wrap; word-break: break-word; }
    .hint { margin: 4px 0 0; font-size: 11.5px; color: #9a918a; }
    .under { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin-top: 6px; min-height: 18px; }
    .foot { display: flex; align-items: center; gap: 12px; padding: 14px 20px; border-top: 1px solid rgba(8,5,3,.1); }
    .foot .say { flex: 1; margin: 0; }
    .spin { animation: jwspin .8s linear infinite; }
    @keyframes jwspin { to { transform: rotate(360deg); } }
    @media (max-width: 880px) {
      .cols { display: block; overflow: auto; }
      .col { display: block; }
      .col + .col { border-left: 0; border-top: 1px solid rgba(8,5,3,.1); }
      .scroll { overflow: visible; }
      .foot { flex-wrap: wrap; }
    }
    @media (prefers-reduced-motion: reduce) { .veil, .win, .spin, .paper { transition: none !important; animation: none !important; } }
  `;
  const X_ICON = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"/></svg>';
  const SPIN_ICON = '<svg class="spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".2" stroke-width="3"/><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
  const SEND_ICON = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M3.105 2.288a.75.75 0 0 0-.826.95l1.414 4.926A1.5 1.5 0 0 0 5.135 9.25h6.115a.75.75 0 0 1 0 1.5H5.135a1.5 1.5 0 0 0-1.442 1.086l-1.414 4.926a.75.75 0 0 0 .826.95 28.897 28.897 0 0 0 15.293-7.155.75.75 0 0 0 0-1.114A28.897 28.897 0 0 0 3.105 2.288Z"/></svg>';

  /** An element. Text is always set as text; `icon` takes one of the constant SVG strings above and nothing else. */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "icon") el.innerHTML = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  /** Append, leaving out what is not there (a bare append would write the word "null"). */
  const put = (el, ...kids) => { for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid); return el; };
  // "reviseApplicationAnswer 404": the backend the extension talks to does not have the review's functions yet.
  const plain = (err, what) => (/\b404\b|not[ -]?found.*function|function.*not[ -]?found/i.test(String(err || "")) ? `The AI cannot change ${what} yet: the JobWatch backend this extension talks to has not been updated with that part. You can still change it by hand.` : String(err || ""));
  const say = (el, text, tone = "") => { el.textContent = text || ""; el.className = `say${tone ? ` ${tone}` : ""}`; el.hidden = !text; };

  // ── The answers ────────────────────────────────────────────────────────────
  const TEXT_KINDS = new Set(["text", "longtext", "number", "cover-text"]);
  const SOURCE = { profile: "Profile", resume: "Resume", rule: "Rule", ai: "AI", you: "You", "ai-revised": "AI, at your word" };
  const isEmpty = (v) => (Array.isArray(v) ? v.length === 0 : !String(v ?? "").trim());
  const sameAnswer = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /** How a box is shown: "text" | "long" | "number" | "select" | "multi" to change here; "file" | "fixed" as it will go in. */
  function modeOf(kind, options, value) {
    if (kind === "file") return "file";
    if (TEXT_KINDS.has(kind)) return kind === "number" ? "number" : kind === "longtext" || kind === "cover-text" || String(value ?? "").length > 90 ? "long" : "text";
    if ((kind === "select" || kind === "boolean") && options?.length) return "select";
    if (kind === "multiselect" && options?.length) return "multi";
    return "fixed";
  }

  /** One row per box: the answers JobWatch has (pkg.fills) and the questions it left for the person (pkg.review). */
  function rowsOf(pkg, also, later) {
    const rows = [];
    for (const r of Array.isArray(pkg.review) ? pkg.review : []) {
      if (!r || !r.label) continue;
      const mode = modeOf(r.kind || "", r.options, "");
      const open = mode === "file" ? "fixed" : mode;
      rows.push({ type: "open", r, label: r.label, help: r.help || "", note: r.note || "", required: r.required !== false, kind: r.kind || "text", options: r.options || null, mode: open,
        cur: open === "multi" ? [] : "", ai: open !== "fixed" });
    }
    for (const f of Array.isArray(pkg.fills) ? pkg.fills : []) {
      if (!f) continue;
      const kind = f.kind || "text";
      const off = typeof later === "function" && !!later(f);
      const mode = off ? "fixed" : modeOf(kind, f.options, f.value);
      const cur = mode === "multi" ? [...(Array.isArray(f.values) && f.values.length ? f.values : f.value != null && f.value !== "" ? [f.value] : [])] : String(f.value ?? "");
      // Whatever can be changed here by hand can be changed by a word to the AI, whoever answered it first.
      const ai = mode !== "fixed" && mode !== "file";
      rows.push({ type: off ? "later" : "fill", f, label: f.label || f.path || f.name || "Field", help: f.help || "", note: "", required: f.required === true, kind, options: f.options || null, mode, cur: off ? "" : cur, ai: ai && !off });
    }
    for (const a of Array.isArray(also) ? also : []) {
      if (a && a.label && a.value) rows.push({ type: "note", label: String(a.label), help: "", note: "", required: false, kind: "note", options: null, mode: "fixed", cur: "", ai: false, text: String(a.value), hint: String(a.hint || "") });
    }
    for (const row of rows) { row.first = JSON.parse(JSON.stringify(row.cur)); row.by = ""; row.aiValue = null; }
    return rows;
  }

  /** What a box that cannot be changed here will hold. */
  function fixedText(row, pkg) {
    const f = row.f;
    if (row.type === "note") return row.text;
    if (!f) return row.note || "Left for you on the form";
    if (row.type !== "later" && row.mode === "file") return (f.file === "cover" || /cover/i.test(f.label || "") ? pkg.coverName || "Cover letter (PDF)" : pkg.resumeName || "Resume (PDF)");
    if (f.kind === "education" && Array.isArray(f.entries)) return f.entries.map((e) => [e.school, [e.degree, e.field].filter(Boolean).join(", ")].filter(Boolean).join(" · ")).join("\n") || "From your resume";
    if (f.kind === "file") return f.file === "cover" || /cover/i.test(f.label || "") ? pkg.coverName || "Cover letter (PDF)" : pkg.resumeName || "Resume (PDF)";
    if (f.kind === "location") return String(f.match || f.value || "");
    if (Array.isArray(f.values) && f.values.length) return f.values.join(", ");
    return String(f.value ?? "");
  }

  // ── The resume, drawn like the paper version (src/components/Resume/TailoredResumeModal.tsx ResumePreview) ──
  const bare = (u) => String(u || "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
  const span = (a, b) => [a, b].filter(Boolean).join(" – ");
  /** "a **b** c" with b in bold (lib/resumeLatex.js emphasisRuns). */
  function rich(text) {
    return String(text ?? "").split("**").map((t, i) => (t ? (i % 2 === 1 ? h("strong", { text: t }) : document.createTextNode(t)) : null));
  }
  function drawResume(paper, resume, contact) {
    paper.replaceChildren();
    const hd = { ...(contact || {}), ...(resume.header || {}) };
    if (hd.name) paper.append(h("p", { class: "name", text: hd.name }));
    const line = [hd.location, hd.phone, hd.email, hd.github && bare(hd.github), hd.linkedin && bare(hd.linkedin)].filter(Boolean).join("  |  ");
    if (line) paper.append(h("p", { class: "contact", text: line }));
    if (resume.summary) paper.append(h("h4", { text: "Profile" }), h("p", null, rich(resume.summary)));
    const groups = resume.skillGroups?.length ? resume.skillGroups : (resume.skills?.length ? [{ label: "Skills", skills: resume.skills }] : []);
    if (groups.some((g) => g?.skills?.length)) {
      paper.append(h("h4", { text: "Skills" }));
      for (const g of groups) if (g?.skills?.length) paper.append(h("p", null, h("strong", { text: `${g.label || "Skills"}: ` }), g.skills.join(", ")));
    }
    const list = (items) => h("ul", null, (items || []).map((b) => h("li", null, rich(typeof b === "string" ? b : b?.text))));
    if (resume.roles?.length) {
      paper.append(h("h4", { text: "Professional Experience" }));
      for (const r of resume.roles) {
        paper.append(
          h("div", { class: "line" }, h("p", null, h("strong", { text: r.company || "" })), h("p", { text: span(r.startDate, r.endDate) })),
          h("div", { class: "line it" }, h("p", { text: r.title || "" }), h("p", { text: r.location || "" })),
          list(r.bullets),
        );
      }
    }
    if (resume.projects?.length) {
      paper.append(h("h4", { text: "Selected Projects" }));
      for (const p of resume.projects) paper.append(h("div", { class: "line" }, h("p", null, h("strong", { text: p.name || "" })), h("p", { text: p.link ? bare(p.link) : "" })), list(p.bullets));
    }
    if (resume.education?.length) {
      paper.append(h("h4", { text: "Education" }));
      for (const e of resume.education) {
        paper.append(
          h("div", { class: "line" }, h("p", null, h("strong", { text: e.institution || "" })), h("p", { text: span(e.startDate, e.endDate) })),
          h("div", { class: "line it" }, h("p", { text: e.degree || "" }), h("p", { text: e.location || "" })),
        );
      }
    }
    if (resume.certifications?.length) paper.append(h("h4", { text: "Certifications" }), h("ul", null, resume.certifications.map((c) => h("li", { text: String(c) }))));
  }
  /** Open a base64 PDF in a new tab. */
  function openPdf(b64, name) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const a = h("a", { href: url, target: "_blank", rel: "noopener", title: name || "resume.pdf" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
  }

  let current = null; // the open window: { close }
  /** Open the window; see the header of this file. Resolves when the person approves or closes it. */
  function open({ pkg, job = {}, key = "path", board = "", also = null, later = null } = {}) {
    if (current) current.close(null);
    return new Promise((resolve) => {
      const host = document.createElement("div");
      host.id = "jw-review";
      host.setAttribute("style", "all: initial !important;"); // a board's own rules reach the host element (see notify.js)
      const root = host.attachShadow({ mode: "open" });
      root.append(h("style", { text: CSS }));
      const rr = pkg.reviewResume || {};
      const who = { source: rr.source || "", externalId: rr.externalId || "", jobTitle: job.title || pkg.jobTitle || "", companyName: job.company || pkg.companyName || "" };
      const rows = rowsOf(pkg, also, later);
      const state = { resume: rr.resume || null, contact: rr.contact || null, revised: !!rr.revised, resumeChanged: false, busy: 0, done: false };

      // ── Frame ──
      let logo = "J";
      try { const u = chrome.runtime.getURL("icons/icon48.png"); if (u) logo = h("img", { src: u, alt: "" }); } catch (_) { /* the letter */ }
      const closeBtn = h("button", { class: "x", type: "button", title: "Close without filling", "aria-label": "Close without filling", icon: X_ICON, onclick: () => finish(null) });
      const head = h("div", { class: "head" },
        h("div", { class: "logo" }, logo),
        h("div", { class: "titles" },
          h("h2", { class: "title", id: "jw-review-title", text: "Review your application" }),
          h("p", { class: "sub", text: [who.jobTitle, who.companyName].filter(Boolean).join(" at ") || board || "This application" })),
        closeBtn);

      // ── The resume ──
      const resumeTag = h("span", { class: "tag" });
      const pdfBtn = h("button", { class: "link", type: "button", text: "Open the PDF", onclick: () => { if (pkg.resumeB64) openPdf(pkg.resumeB64, pkg.resumeName); } });
      const paper = h("div", { class: "paper" });
      const resumeScroll = h("div", { class: "scroll" }, paper);
      const askIn = h("textarea", { class: "in", rows: "2", maxlength: "600", "aria-label": "What to change on the resume", placeholder: "A section, a line, a word: “drop the Kafka bullet”, “rewrite the summary to lead with payments”, “say 3M invoices, not 2M”" });
      const askBtn = h("button", { class: "btn ghost", type: "button", text: "Change" });
      const askSay = h("p", { class: "say", hidden: true, role: "status" });
      const resetBtn = h("button", { class: "link", type: "button", text: "Start over from the first version", hidden: true });
      // Named, so it is found: what is typed here changes the resume, and the PDF that is uploaded is made again from it.
      const ask = h("div", { class: "ask" }, h("p", { class: "asklabel", text: "Ask AI to change the resume PDF" }), h("div", { class: "askrow" }, askIn, askBtn), askSay, h("div", { class: "under" }, resetBtn));
      const resumeCol = h("div", { class: "col" }, h("div", { class: "colhead" }, h("span", { class: "eyebrow", text: "Resume" }), resumeTag, pdfBtn), resumeScroll, ask);

      function paintResume() {
        pdfBtn.hidden = !pkg.resumeB64;
        resetBtn.hidden = !state.revised;
        if (state.resume) {
          drawResume(paper, state.resume, state.contact);
          resumeTag.textContent = state.revised ? "Changed by you" : "Made for this job";
          resumeTag.className = `tag ${state.revised ? "warn" : "ok"}`;
          ask.hidden = !rr.jobId;
          return;
        }
        // No tailored resume (AI off for the account, the job not held, a failure): the saved one goes up, as it does without the review.
        // Or the job's own resume came as the PDF alone (functions not yet updated to send what it says): it still
        // goes up, it is read in the PDF, and the AI can still be asked to change it (it is then drawn here).
        const made = !!pkg.resumeB64 && pkg.resumeTailored === true;
        ask.hidden = !(made && rr.jobId);
        resumeTag.textContent = made ? "Made for this job" : pkg.resumeB64 ? "Your saved resume" : "No resume";
        resumeTag.className = `tag ${made ? "ok" : "warn"}`;
        paper.replaceChildren();
        put(paper,
          h("p", { text: made ? `The resume made for this job will be uploaded: ${pkg.resumeName || "resume.pdf"}. Open the PDF to read it.`
            : pkg.resumeB64 ? `Your saved resume will be uploaded: ${pkg.resumeName || "resume.pdf"}.` : "There is no resume to upload. Add one on your JobWatch Profile page." }),
          made ? h("p", { class: "contact", style: "margin-top:8px", text: "It is not drawn here yet. To change a section or a line of it, say so in the box below." })
            : rr.error ? h("p", { class: "contact", style: "margin-top:8px", text: `A resume made for this job was not available (${rr.error}).` }) : null,
        );
      }
      async function reviseResume(payload, working) {
        if (state.busy || !rr.jobId) return;
        setBusy(1);
        paper.classList.add("busy");
        askBtn.replaceChildren(h("span", { icon: SPIN_ICON, style: "display:flex" }), working);
        say(askSay, "Rewriting and typesetting the resume. This takes about half a minute.");
        const res = await send({ type: "REVISE_RESUME", jobId: rr.jobId, source: who.source, externalId: who.externalId, ...payload });
        paper.classList.remove("busy");
        askBtn.replaceChildren("Change");
        setBusy(-1);
        if (!res?.ok || !res.data?.resume) { say(askSay, plain(res?.error, "the resume").replace(" You can still change it by hand.", "") || "The resume could not be changed. Try again.", "err"); return; }
        const d = res.data;
        state.resume = d.resume;
        state.contact = d.contact || state.contact;
        state.revised = !!d.revised;
        // Changed from what the window opened with: a change undone by "Start over" is no change.
        state.resumeChanged = state.revised || !!rr.revised;
        if (d.pdfBase64) { pkg.resumeB64 = d.pdfBase64; pkg.resumeName = d.fileName || pkg.resumeName; pkg.resumeTailored = true; }
        pkg.reviewResume = { ...rr, resume: d.resume, contact: state.contact, revised: state.revised, fileName: d.fileName || rr.fileName };
        if (!payload.reset) askIn.value = "";
        paintResume();
        say(askSay, d.note || "Changed.", "ok");
        resumeScroll.scrollTop = 0;
        count();
      }
      askBtn.addEventListener("click", () => { const t = askIn.value.trim(); if (t.length < 2) { say(askSay, "Say what to change.", "err"); askIn.focus(); return; } reviseResume({ instruction: t }, "Changing…"); });
      askIn.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); askBtn.click(); } });
      resetBtn.addEventListener("click", () => reviseResume({ reset: true }, "Restoring…"));

      // ── The answers ──
      const countTag = h("span", { class: "tag quiet" });
      const list = h("div", { class: "scroll" });
      const answersCol = h("div", { class: "col" }, h("div", { class: "colhead" }, h("span", { class: "eyebrow", text: "Answers" }), countTag), list);

      function drawRow(row) {
        const el = h("div", { class: "row" });
        const srcTag = h("span", { class: "tag quiet" });
        const under = h("div", { class: "under" });
        const rowSay = h("p", { class: "say", hidden: true, role: "status" });
        const mark = () => {
          const changed = !sameAnswer(row.cur, row.first);
          const src = changed ? row.by || "you" : row.type === "fill" ? row.f.source || "" : "";
          srcTag.textContent = row.type === "open" && !changed ? "Needs you" : SOURCE[src] || "";
          srcTag.className = `tag ${row.type === "open" && !changed ? "warn" : changed ? "ok" : "quiet"}`;
          srcTag.hidden = !srcTag.textContent;
          undo.hidden = !changed;
          count();
        };
        const set = (v, by) => { row.cur = v; if (by) { row.by = by; row.aiValue = JSON.stringify(v); } else row.by = row.aiValue && JSON.stringify(v) === row.aiValue ? "ai-revised" : "you"; mark(); };
        let paintControl = () => {};
        const ctl = h("div", { class: "ctl" });
        if (row.mode === "text" || row.mode === "number" || row.mode === "long") {
          const input = row.mode === "long"
            ? h("textarea", { class: "in", rows: String(Math.min(12, Math.max(3, Math.ceil(String(row.cur).length / 70) + 1))), "aria-label": row.label })
            : h("input", { class: "in", type: "text", inputmode: row.mode === "number" ? "decimal" : null, "aria-label": row.label });
          input.value = row.cur;
          input.addEventListener("input", () => set(input.value));
          paintControl = () => { input.value = row.cur; };
          ctl.append(input);
          row.focus = () => input.focus();
        } else if (row.mode === "select") {
          const sel = h("select", { class: "in", "aria-label": row.label });
          // The answer as it stands is always on the list (a form can word it a little differently from its options).
          const opts = row.options.some((o) => o === row.cur) || !row.cur ? row.options : [row.cur, ...row.options];
          if (!row.cur) sel.append(h("option", { value: "", text: "Choose…" }));
          for (const o of opts) sel.append(h("option", { value: o, text: o }));
          sel.value = row.cur;
          sel.addEventListener("change", () => set(sel.value));
          paintControl = () => { if (![...sel.options].some((o) => o.value === row.cur)) sel.append(h("option", { value: row.cur, text: row.cur })); sel.value = row.cur; };
          ctl.append(sel);
          row.focus = () => sel.focus();
        } else if (row.mode === "multi") {
          const box = h("div", { class: "opts", role: "group", "aria-label": row.label });
          const draw = () => {
            box.replaceChildren(...[...new Set([...row.options, ...row.cur])].map((o) => {
              const c = h("input", { type: "checkbox" });
              c.checked = row.cur.includes(o);
              c.addEventListener("change", () => set(c.checked ? [...row.cur, o] : row.cur.filter((x) => x !== o)));
              return h("label", { class: "opt" }, c, h("span", { text: o }));
            }));
          };
          draw();
          paintControl = draw;
          ctl.append(box);
        } else {
          ctl.append(h("div", { class: "ro", text: fixedText(row, pkg) || "—" }));
          const why = row.type === "note" ? row.hint : row.type === "later" ? "" : row.mode === "file" ? (row.f && !(row.f.file === "cover" || /cover/i.test(row.f.label || "")) ? "The resume on the left." : "Written for this job.")
            : row.type === "open" ? "Answer it on the form after it is filled." : "Shown as it will go in. To change it, change it on the form after it is filled.";
          if (why) ctl.append(h("p", { class: "hint", text: why }));
        }
        const undo = h("button", { class: "link", type: "button", text: "Undo", hidden: true, onclick: () => { row.cur = JSON.parse(JSON.stringify(row.first)); row.by = ""; row.aiValue = null; paintControl(); say(rowSay, ""); mark(); } });
        if (row.ai) {
          const aiIn = h("input", { class: "in", type: "text", maxlength: "600", "aria-label": `What to change in: ${row.label}`, placeholder: row.type === "open" ? "Tell the AI what to answer" : "Tell the AI what to change: “shorter”, “mention the payments work”" });
          const aiBtn = h("button", { class: "btn ghost", type: "button", text: "Change" });
          const aiRow = h("div", { class: "askrow", hidden: true, style: "margin-top:8px" }, aiIn, aiBtn);
          const toggle = h("button", { class: "link", type: "button", text: row.type === "open" ? "Ask AI to answer" : "Ask AI to change", onclick: () => { aiRow.hidden = !aiRow.hidden; if (!aiRow.hidden) aiIn.focus(); } });
          const run = async () => {
            const t = aiIn.value.trim();
            if (t.length < 2) { say(rowSay, "Say what to change.", "err"); aiIn.focus(); return; }
            if (state.busy) return;
            setBusy(1);
            aiBtn.replaceChildren(h("span", { icon: SPIN_ICON, style: "display:flex" }), "Changing…");
            say(rowSay, "");
            const res = await send({ type: "REVISE_ANSWER", label: row.label, help: row.help, kind: row.mode === "long" && row.kind !== "cover-text" ? "longtext" : row.kind, options: row.options || [], current: row.cur, instruction: t, eeo: row.f?.eeo || "", ...who });
            aiBtn.replaceChildren("Change");
            setBusy(-1);
            const d = res?.ok ? res.data : null;
            const v = d ? (row.mode === "multi" ? (Array.isArray(d.values) ? d.values : d.value != null ? [d.value] : null) : (d.value ?? (Array.isArray(d.values) ? d.values[0] : null))) : null;
            if (v == null || isEmpty(v)) { say(rowSay, plain(res?.error, "this answer") || "The AI could not change it. Change it by hand.", "err"); return; }
            set(row.mode === "multi" ? v : String(v), "ai-revised");
            paintControl();
            aiIn.value = "";
            aiRow.hidden = true;
            say(rowSay, "Changed by the AI, as you asked. Read it before you approve.", "ok");
          };
          aiBtn.addEventListener("click", run);
          aiIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } });
          under.append(toggle, undo);
          put(el, h("div", { class: "qline" }, h("p", { class: "q" }, row.label, row.required ? h("span", { class: "req", text: "*", title: "Required" }) : null), srcTag), row.help ? h("p", { class: "help", text: row.help, title: row.help }) : null,
            row.type === "open" && row.note ? h("p", { class: "hint", text: row.note }) : null, ctl, aiRow, under, rowSay);
        } else {
          under.append(undo);
          put(el, h("div", { class: "qline" }, h("p", { class: "q" }, row.label, row.required ? h("span", { class: "req", text: "*", title: "Required" }) : null), srcTag), row.help ? h("p", { class: "help", text: row.help, title: row.help }) : null,
            row.type === "open" && row.note && row.mode !== "fixed" ? h("p", { class: "hint", text: row.note }) : null, ctl, under, rowSay);
        }
        row.mark = mark;
        return el;
      }

      // ── Foot ──
      const footSay = h("p", { class: "say", text: "" });
      const cancelBtn = h("button", { class: "btn ghost", type: "button", text: "Cancel", onclick: () => finish(null) });
      const okBtn = h("button", { class: "btn", type: "button" }, h("span", { icon: SEND_ICON, style: "display:flex" }), "Approve and apply");
      okBtn.addEventListener("click", () => finish(apply()));
      const foot = h("div", { class: "foot" }, footSay, cancelBtn, okBtn);

      function count() {
        const open = rows.filter((r) => r.type === "open");
        const left = open.filter((r) => isEmpty(r.cur)).length;
        const changed = rows.filter((r) => !sameAnswer(r.cur, r.first)).length;
        countTag.textContent = `${rows.filter((r) => r.type === "fill").length} to fill${open.length ? ` · ${left} left for you` : ""}`;
        const emptied = rows.filter((r) => r.type === "fill" && r.required && isEmpty(r.cur) && !isEmpty(r.first)).length;
        footSay.textContent = [
          "Nothing is filled until you approve.",
          changed ? `${changed} answer${changed === 1 ? "" : "s"} changed.` : "",
          state.resumeChanged ? "The resume was changed." : "",
          left ? `${left} question${left === 1 ? " is" : "s are"} left for you on the form.` : "",
          emptied ? `${emptied} required answer${emptied === 1 ? " is" : "s are"} empty.` : "",
        ].filter(Boolean).join(" ");
      }
      function setBusy(d) {
        state.busy = Math.max(0, state.busy + d);
        const on = state.busy > 0;
        okBtn.disabled = on;
        askBtn.disabled = on;
        resetBtn.disabled = on;
      }

      /** Approve: write what the window shows into the computed application. */
      function apply() {
        const out = { edited: 0, aiRevised: 0, answered: 0, cleared: 0, resumeRevised: state.resumeChanged };
        const tally = (row) => { if (row.by === "ai-revised") out.aiRevised++; else out.edited++; };
        for (const row of rows) {
          if (row.mode === "file" || row.mode === "fixed" || sameAnswer(row.cur, row.first)) continue;
          const multi = row.mode === "multi";
          const value = multi ? row.cur.map(String) : String(row.cur).trim();
          if (row.type === "fill") {
            const f = row.f;
            if (isEmpty(value)) {
              // Emptied: nothing is typed there. A required one is left for the person, on the form.
              const i = pkg.fills.indexOf(f);
              if (i >= 0) pkg.fills.splice(i, 1);
              if (row.required) (pkg.review = Array.isArray(pkg.review) ? pkg.review : []).push({ label: row.label, note: "left empty in your review", path: f.path || f.name || "" });
              out.cleared++;
              continue;
            }
            if (multi) { f.values = value; if ("value" in f) f.value = value[0]; } else f.value = value;
            f.source = row.by || "you";
            tally(row);
          } else {
            if (isEmpty(value)) continue;
            const r = row.r;
            // Ashby and Lever find a box by its path; Greenhouse by its name, else by its label.
            if (key === "path" && !r.path) continue;
            const f = { label: r.label, ...(r.path ? { [key]: r.path } : {}), kind: row.kind === "unknown" ? "text" : row.kind, required: row.required, source: row.by || "you",
              ...(multi ? { values: value, ...(key === "name" ? { value: value[0] } : {}) } : { value }) };
            pkg.fills.push(f);
            const i = pkg.review.indexOf(r);
            if (i >= 0) pkg.review.splice(i, 1);
            out.answered++;
            tally(row);
          }
        }
        pkg.reviewed = { at: Date.now(), ...out };
        return out;
      }

      // ── Mount ──
      const openRows = rows.filter((r) => r.type === "open");
      if (openRows.length) list.append(h("p", { class: "group", text: `Left for you (${openRows.length})` }), ...openRows.map(drawRow), h("p", { class: "group", style: "margin-top:14px", text: "What JobWatch will fill" }));
      list.append(...rows.filter((r) => r.type === "fill").map(drawRow));
      const off = rows.filter((r) => r.type === "later");
      if (off.length) list.append(h("p", { class: "group", style: "margin-top:14px", text: "Only if the form asks" }), h("p", { class: "hint", text: "These boxes are not on the form now. An answer goes in only if the form shows its box." }), ...off.map(drawRow));
      const notes = rows.filter((r) => r.type === "note");
      if (notes.length) list.append(h("p", { class: "group", style: "margin-top:14px", text: "Also on this form" }), ...notes.map(drawRow));
      if (!rows.length) list.append(h("p", { class: "say", text: "No answers were computed for this form." }));
      const win = h("div", { class: "win", role: "dialog", "aria-modal": "true", "aria-labelledby": "jw-review-title", tabindex: "-1" }, head, h("div", { class: "cols" }, resumeCol, answersCol), foot);
      const veil = h("div", { class: "veil" }, win);
      root.append(veil);
      paintResume();
      for (const row of rows) row.mark();

      // The page behind stays still and hears none of the typing (boards bind their own keys).
      const pageOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
      const quiet = (e) => e.stopPropagation();
      for (const t of ["keydown", "keyup", "keypress", "input", "change", "paste", "wheel"]) host.addEventListener(t, quiet);
      const onKey = (e) => {
        if (e.key === "Escape" && !state.busy) { e.preventDefault(); finish(null); return; }
        if (e.key !== "Tab") return;
        // Keep Tab inside the window.
        const items = [...win.querySelectorAll("button, input, select, textarea")].filter((x) => !x.disabled && !x.hidden && x.getClientRects().length);
        if (!items.length) return;
        const at = items.indexOf(root.activeElement);
        if (e.shiftKey && at <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
        else if (!e.shiftKey && at === items.length - 1) { e.preventDefault(); items[0].focus(); }
      };
      win.addEventListener("keydown", onKey);
      document.documentElement.appendChild(host);
      // Greenhouse's form inside a company's own careers page is a frame as tall as the whole form, so "the middle
      // of the screen" is the middle of the form, often out of sight. There the window sits in the part of the
      // frame that is on screen (an IntersectionObserver sees that from inside a frame of another site).
      let band = null;
      if (window.top !== window && typeof IntersectionObserver === "function") {
        veil.style.alignItems = "flex-start";
        const place = (r) => {
          if (!r || r.height < 240) return;
          win.style.marginTop = `${Math.max(0, Math.round(r.top))}px`;
          win.style.height = `${Math.max(320, Math.min(880, Math.round(r.height) - 32))}px`;
        };
        band = new IntersectionObserver((entries) => place(entries[entries.length - 1]?.intersectionRect), { threshold: Array.from({ length: 51 }, (_, i) => i / 50) });
        band.observe(veil);
      }
      // React can replace <html> (see notify.js): the window goes back on whichever one the page has now.
      const keeper = setInterval(() => { if (!state.done && !host.isConnected && document.documentElement) document.documentElement.appendChild(host); }, 1000);
      requestAnimationFrame(() => requestAnimationFrame(() => { veil.classList.add("on"); (openRows[0]?.focus || (() => win.focus()))(); }));

      function finish(result) {
        if (state.done) return;
        state.done = true;
        current = null;
        clearInterval(keeper);
        band?.disconnect();
        document.documentElement.style.overflow = pageOverflow;
        veil.classList.remove("on");
        setTimeout(() => host.remove(), 220);
        resolve(result);
      }
      current = { close: finish };
    });
  }

  window.__jwApprove = { open, isOpen: () => !!current };
})();
