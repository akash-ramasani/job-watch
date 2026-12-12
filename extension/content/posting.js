// posting.js — the JobWatch card on a job's own page, before its application form (2026-12-12).
//
// The card with "Auto apply" and "Review first" used to appear only on the application form itself. A person who
// opens a posting (from the Jobs page, from a search) lands on its description: on Ashby the form is another tab of
// the page, on Lever another page. The card is now on the posting too, so the decision is made where the job is
// read. Pressing a button opens the application and starts that choice there (the board's own script picks it up:
// content/ashby.js, content/lever.js startIntent).
//
// This is the person's own doing, one job at a time, and has nothing to do with the unattended runner: it is there
// when auto-apply is paused (the popup's Pause) and when it is off. The card says so when it is.
//
// Ashby is one page that changes its address without loading again. Watched here:
//   - a posting showing            -> the card;
//   - its Application tab opened   -> the form's own scripts are asked for (background INJECT_BOARD; the manifest
//                                     only puts them on a page loaded at …/application), or told to offer again;
//   - anything else (a job list)   -> no card.
// Never in a tab the runner opened (AUTO_JOB), and only in the top frame.
(function () {
  "use strict";
  if (window.__jwPosting || window.top !== window) return;
  window.__jwPosting = true;

  const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const BOARDS = [
    { name: "ashby", re: new RegExp(`^https://jobs\\.ashbyhq\\.com/([^/?#]+)/(${UUID})(/application)?/?(?:[?#]|$)`, "i"), form: (m) => `https://jobs.ashbyhq.com/${m[1]}/${m[2]}/application`, onePage: true },
    { name: "lever", re: new RegExp(`^https://jobs\\.(eu\\.)?lever\\.co/([^/?#]+)/(${UUID})(/apply)?/?(?:[?#]|$)`, "i"), form: (m) => `https://jobs.${m[1] || ""}lever.co/${m[2]}/${m[3]}/apply` },
  ];
  /** Where this page is: { board, id, onForm, formUrl } for a posting or its application, else null. */
  function where(href = location.href) {
    for (const b of BOARDS) {
      const m = String(href).match(b.re);
      if (!m) continue;
      const id = (b.name === "ashby" ? m[2] : m[3]).toLowerCase();
      return { board: b, id, onForm: !!m[m.length - 1], formUrl: b.form(m) };
    }
    return null;
  }
  const send = (msg) => new Promise((res) => { try { chrome.runtime.sendMessage(msg, (r) => res(chrome.runtime.lastError ? null : r)); } catch (_) { res(null); } });

  /** Open the application and have it start `mode` ("auto" | "review") there. */
  function start(at, mode) {
    // Read by the form's own script within a minute and a half, for this job only.
    try { sessionStorage.setItem("jwStart", JSON.stringify({ mode, id: at.id, at: Date.now() })); } catch (_) { /* storage refused: the form's card offers the two buttons again */ }
    window.__jwNotify?.show("JobWatch is opening the application…", "working");
    // The posting's own query (a referral or source tag) goes with it.
    location.assign(at.formUrl + location.search);
  }

  let shownFor = "";   // the posting the card is up for
  let asked = false;   // the form's scripts were asked for (once a page)
  let wasOnForm = null;
  async function look() {
    const at = where();
    if (!at) {
      if (shownFor) { shownFor = ""; window.__jwNotify?.hide(); }
      wasOnForm = null;
      return;
    }
    if (at.onForm) {
      shownFor = "";
      if (wasOnForm === true) return;
      wasOnForm = true;
      // A page loaded on its form has the form's scripts from the manifest. One that got there by a tab of the same
      // page (Ashby) has not.
      if (!at.board.onePage) return;
      if (typeof window.__jwAshbyOffer === "function") { window.__jwAshbyOffer(); return; }
      if (asked) return;
      asked = true;
      await send({ type: "INJECT_BOARD", board: at.board.name });
      return;
    }
    wasOnForm = false;
    // An application was started on this page (Ashby, filled or sent): its card stays as it is.
    if (window.__jwFlowStarted) return;
    if (shownFor === at.id || !window.__jwNotify) return;
    shownFor = at.id;
    const note = (await window.__jwNotify.pausedNote?.()) || "";
    if (shownFor !== at.id || where()?.onForm) return; // moved on while asking
    window.__jwNotify.launcher({
      text: `${note}Auto apply opens the application, fills it from your JobWatch profile and submits it. Review first shows you the resume and every answer before anything is filled.`,
      label: "Auto apply",
      onClick: () => start(at, "auto"),
      second: { label: "Review first", onClick: () => start(at, "review") },
    });
  }

  (async () => {
    // A tab the unattended runner opened is the runner's.
    const job = (await send({ type: "AUTO_JOB" }))?.job || null;
    if (job) return;
    // A page loaded on its form: the form's own script has the card; this one only watches for the way back.
    if (where()?.onForm) wasOnForm = true;
    look().catch(() => {});
    let last = location.href;
    setInterval(() => { if (location.href !== last) { last = location.href; look().catch(() => {}); } }, 500);
  })();

  window.__jwPostingWhere = where; // for the tests
})();
