// submit-flow.js — one Submit flow for Ashby, Greenhouse, Lever and Rippling
// (Rippling: auto-apply tabs only, content/universal.js ripplingSubmit).
//
//   await __jwSubmit(board) -> { status: "submitted" | "needs_attention", note }
//
// Press Submit -> watch the page -> submitted? record it. Otherwise read what
// the form says is wrong, put back what the board dropped (board.refill), hand
// every flagged or empty field to the AI with the form's own words
// (__jwRescue, content/rescue.js) and press Submit again. Four presses at
// most, plus one plain extra press when nothing needed fixing (boards
// sometimes take the same form on a second press). It never submits in a
// test run (jwNoSubmit) or without the resume, and stops at a CAPTCHA (never
// solved) or a spam-check refusal.
//
// The board object (content/ashby.js, greenhouse.js, lever.js):
//   name                 "Ashby"
//   prefix               "Auto-apply" | "JobWatch" (the card's first words)
//   say(text, items?)    show the JobWatch card
//   button()             the board's own Submit button, or null
//   submitted()          -> bool: the board confirmed the application
//   errors()             -> [{ label, text, path?, form? }] (form: the whole form's message)
//   empty()              -> [label] required fields still empty
//   resumeMissing()      -> label | null
//   ledger(event, extra) the application record
//   answersLog, meta { jobTitle, companyName }, needs [labels]
// optional:
//   refill()             -> n fields put back from the computed answers
//   sending()            -> bool: the application is still on its way
//   beforeClick()        e.g. mark every field touched
//   afterWatch(round)    trace what the page showed
//   reasons()            extra lines for the record
//   isFile(label)        a file box (never the AI's)
//   code                 { needed(), fetch(since), enter(code) } emailed security code
//   quietMs              no answer for this long (and not sending): look again (default 30 s)
//   noReview             skip the AI check of the whole form before the first press
//   approved             the person read and approved every answer first ("Review first", content/review.js,
//                        2026-12-12): what goes in is what they approved. The AI changes nothing: no check of
//                        the whole form, no AI on an empty or flagged field. The board's refill (the approved
//                        answers again) still runs; what the form then refuses is listed for the person.
//   captcha()            -> truthy: the board's own challenge needs a person (a
//                        widget the frame check below cannot see, e.g. Rippling's
//                        Cloudflare Turnstile in a closed shadow root)
(function () {
  "use strict";
  if (window.__jwSubmit) return;
  const sleep = (ms) => (window.__jwWait ? window.__jwWait(ms) : new Promise((r) => setTimeout(r, ms)));
  const send = (msg) => new Promise((res) => { try { chrome.runtime.sendMessage(msg, (r) => res(r || { ok: false, error: chrome.runtime.lastError?.message || "no answer" })); } catch (e) { res({ ok: false, error: e.message }); } });
  const safe = async (fn, fallback) => { try { const v = await fn(); return v ?? fallback; } catch { return fallback; } };
  const PRESSES = 4;
  const MAX_WAIT = 90 * 1000;
  const SPAM = /spam|flagged|\bbot\b|suspicious|unusual activity/i;
  const FILE = /^(resume|cv|resume\/cv|cover letter)\b|\battach|upload/i;

  // A challenge counts only when a person could see it (reCAPTCHA keeps a hidden frame on the page).
  function onScreen(el) {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 100 && r.height > 100 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  }
  const captchaVisible = () => [...document.querySelectorAll("iframe[src*='recaptcha'][src*='bframe'], iframe[src*='hcaptcha'][src*='challenge'], iframe[title*='challenge' i]")].some(onScreen);
  const REDUCED = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const glide = (el) => { try { el.scrollIntoView({ behavior: REDUCED || document.hidden ? "auto" : "smooth", block: "center" }); } catch (_) { /* old pages */ } };
  // The board says the person's code was refused or a new one was sent.
  const codeResent = () => /\b(new|another) (security |verification )?code (has been |was )?(sent|emailed)|code (has been |was )?re-?sent|resent/i.test((document.body?.innerText || "").slice(0, 8000));

  // One page, one record (2026-12-05): every needs_attention return used to
  // start its own 30-minute watcher, and the card's "Submit application"
  // started a second flow beside the first, so one submission was recorded
  // two or three times. The watcher, the "recorded" flag and the running flow
  // are shared by every call on the page.
  const page = { watching: false, recorded: false, running: null };

  window.__jwSubmit = async function submitFlow(b) {
    // A flow already pressing Submit on this page: the second caller (the
    // card's button during an auto run) waits for it instead of pressing too.
    if (page.running) return page.running;
    if (page.recorded) return { status: "submitted", note: "" };
    page.running = submitFlowOnce(b);
    try { return await page.running; } finally { page.running = null; }
  };

  async function submitFlowOnce(b) {
    const say = (t, items) => b.say(`${b.prefix || "JobWatch"}: ${t}`, items);
    const log = (...a) => console.log(`[JobWatch/${b.name}] submit:`, ...a);
    const answersLog = b.answersLog || {};
    const meta = b.meta || {};
    const isFile = (l) => (b.isFile && b.isFile(l)) || FILE.test(String(l || ""));
    // Approved by the person beforehand: the AI rewrites nothing (see `approved` above), and the record says so.
    const approved = !!b.approved;
    const seen = approved ? { reviewed: true } : {};
    // Handed to the person: keep watching, and when the board confirms (they
    // pressed Submit), record it, so the card and the "needs you" count do not
    // stay wrong next to a "Success" page. 30 minutes at most.
    const watchForHand = () => {
      if (page.watching) return;
      page.watching = true;
      const t0 = Date.now();
      const tick = async () => {
        if (page.recorded || Date.now() - t0 > 30 * 60 * 1000) { page.watching = false; return; }
        if (page.running) { setTimeout(tick, 3000); return; } // a flow is pressing Submit: it records its own result
        const codeOpen = b.code ? await safe(() => b.code.needed(), false) : false;
        if (!codeOpen && await isDone()) { log("submitted by hand"); page.watching = false; await recordDone(); return; }
        setTimeout(tick, 3000);
      };
      setTimeout(tick, 3000);
    };
    const recordDone = async () => {
      if (page.recorded) return { status: "submitted", note: "" };
      page.recorded = true;
      await b.ledger("submitted", { answersLog });
      say("submitted and recorded.");
      return { status: "submitted", note: "" };
    };

    // What the page's network watcher saw (content/ashby-net.js, MAIN world).
    const netState = () => { try { return { ok: [], pending: 0, ...JSON.parse(document.documentElement.getAttribute("data-jw-net") || "{}") }; } catch { return { ok: [], pending: 0 }; } };
    let pressedAt = 0;
    const acceptedSincePress = () => !!pressedAt && netState().ok.some((t) => t >= pressedAt);
    // A thank-you line that is on the page before anything was pressed (the
    // job description's own "Thanks for applying!", 2026-12-05) is not a
    // confirmation: then submitted() counts only with the board's accepted
    // reply, or with its Submit button gone.
    const readsDoneBefore = await safe(() => b.submitted(), false);
    if (readsDoneBefore) log("the page reads as submitted before any press: needs the board's reply or the form gone too");
    async function isDone() {
      if (!await safe(() => b.submitted(), false)) return false;
      if (!readsDoneBefore) return true;
      return acceptedSincePress() || !b.button();
    }

    if ((await safe(() => chrome.storage.local.get("jwNoSubmit"), {})).jwNoSubmit) return { status: "needs_attention", note: "test run: not submitted" };
    // Never without the resume: put it back once, then stop.
    let noResume = await safe(() => b.resumeMissing(), null);
    if (noResume && b.refill) { await safe(() => b.refill(), 0); noResume = await safe(() => b.resumeMissing(), null); }
    if (noResume) { say("the resume would not attach. Attach it and press Submit.", [noResume]); return { status: "needs_attention", note: "resume would not attach" }; }
    // A required field went empty since the fill: put it back before the first press.
    if (b.refill && (await safe(() => b.empty(), [])).length) await safe(() => b.refill(), 0);

    // One look at the whole form before the first press: answers that are
    // wrong next to the rest (a code in a question box, an empty signing date,
    // "details" after a No) are fixed by the AI first. One still wrong stops
    // here for the person rather than going in wrong.
    if (window.__jwReview && !b.noReview && !approved) {
      say("checking every answer before Submit…");
      const rv = await safe(() => window.__jwReview(meta, (t) => say(t)), null);
      log("review:", rv);
      // Fixes moved the page to their fields: glide back down to Submit.
      if (rv?.issues?.length) { const btn0 = b.button(); if (btn0) { glide(btn0); await sleep(500); } }
      for (const f of rv?.fixed || []) answersLog[`review:${f.question}`] = { label: f.question, answer: f.answer || f.fix || "(fixed by review)", type: "ai-review", source: "ai" };
      // Only a required question still wrong holds the application back; an
      // optional one the AI could not fix goes in as it is (Clipboard,
      // 2026-11-09: an empty optional "If you selected Other…" stopped a good form).
      const wrong = (rv?.left || []).filter((i) => i.severity === "wrong" && i.required);
      if (wrong.length) {
        const needsAttention = wrong.map((i) => ({ label: i.question.slice(0, 200), path: "", note: `review before Submit: ${i.problem}${i.fix ? ` (should be: ${i.fix})` : ""}` }));
        b.ledger("filled", { answersLog, needsAttention, reasons: await safe(() => b.reasons?.(), []), ...seen }).catch?.(() => {});
        if (window.__jwLearnManual) window.__jwLearnManual(wrong.map((i) => i.question), meta);
        say("these answers look wrong and could not be fixed. Check them, then press Submit:", wrong.map((i) => `${i.question.slice(0, 80)}: ${i.problem}`));
        watchForHand();
        return { status: "needs_attention", note: `review: ${wrong.map((i) => `${i.question.slice(0, 50)}: ${i.problem}`).slice(0, 3).join("; ")}` };
      }
    }

    let codeTries = 0;
    let extraPress = false;
    const rescueWhy = new Map(); // label -> why the AI rescue could not fill it

    // Never a press with a required field known to be empty (EvenUp,
    // 2026-12-05: Submit was pressed, the form refused, and only then was the
    // field filled). Each one goes to the AI in place first; one it confirms
    // is still empty stops here for the person.
    {
      const emptyNow = (await safe(() => b.empty(), [])).filter((l) => l && !isFile(l));
      const stuck = [];
      for (const label of emptyNow.slice(0, 10)) {
        if (!window.__jwRescue || approved) { stuck.push(label); continue; }
        say(`filling before Submit: ${String(label).slice(0, 90)}`);
        const r = await safe(() => window.__jwRescue(label, { ...meta, error: "This field is required.", force: true }), null);
        log("before the first press:", label, r);
        if (r?.ok) answersLog[`rescue:${label}`] = { label, answer: r.answer || "(AI rescue)", type: "ai-rescue", source: "ai" };
        else if (r && r.filled) { /* reads as answered after all */ }
        else { stuck.push(label); if (r?.why || r?.error) rescueWhy.set(label, String(r.why || r.error).slice(0, 160)); }
      }
      const still = stuck.length ? (await safe(() => b.empty(), [])).filter((l) => stuck.includes(l)) : [];
      if (still.length) {
        const needsAttention = still.map((l) => ({ label: l, path: "", note: `required and empty before Submit${rescueWhy.has(l) ? `. AI: ${rescueWhy.get(l)}` : ""}` }));
        b.ledger("filled", { answersLog, needsAttention, reasons: await safe(() => b.reasons?.(), []), ...seen }).catch?.(() => {});
        if (window.__jwLearnManual) window.__jwLearnManual(still, meta);
        say("these required fields are still empty. Fill them in, then press Submit:", still);
        watchForHand();
        return { status: "needs_attention", note: `required and empty: ${still.slice(0, 4).join("; ")}` };
      }
      if (emptyNow.length) { const btn1 = b.button(); if (btn1) { glide(btn1); await sleep(400); } }
    }
    let last = { errs: [], formSaid: "" };
    const press = async (btn) => { glide(btn); await sleep(250); await safe(() => b.beforeClick?.(), null); btn.click(); };

    /** Watch after a press: { done } | { stop, note } | { errs } */
    async function watch() {
      let t0 = Date.now();
      let clickedAt = Date.now();
      while (Date.now() - t0 < MAX_WAIT) {
        await sleep(2000);
        const codeOpen = b.code ? await safe(() => b.code.needed(), false) : false;
        if (!codeOpen && await isDone()) return { done: true };
        if (captchaVisible() || (b.captcha && await safe(() => b.captcha(), false))) return { stop: true, note: "CAPTCHA challenge", say: `${b.name} is showing a CAPTCHA. Solve it and press Submit.` };
        if (codeOpen) {
          // The card shows the code arriving and being typed (notify.js otp),
          // in step with the page's own boxes (STEP_MS a character).
          const ui = window.__jwNotify?.otp;
          const STEP_MS = 90;
          // A code was entered already and the box is still here after the wait
          // below: the board refused it. Gmail is asked again only when the page
          // says a new code went out (the used one is never returned, so the
          // fetch would poll the full 3 minutes for an email that never comes).
          if (codeTries >= 1 && !codeResent()) { ui?.({ state: "failed", text: `${b.name} did not accept the code. Enter it from your email and press Submit.` }); return { stop: true, note: "security code not accepted", say: "the security code was not accepted. Enter it from your email and press Submit." }; }
          if (codeTries >= 2) { ui?.({ state: "failed", text: `${b.name} did not accept the code. Enter it from your email and press Submit.` }); return { stop: true, note: "security code not accepted", say: "the security code was not accepted. Enter it from your email and press Submit." }; }
          codeTries++;
          if (ui) ui({ state: "waiting", text: `${b.name} emailed a security code. Waiting for it in Gmail…` }); else say(`${b.name} emailed a security code. Reading it from Gmail…`);
          const r = await safe(() => b.code.fetch(clickedAt), { ok: false, error: "no answer" });
          if (!r?.ok || !r.code) { ui?.({ state: "failed", text: `Could not get the code (${r?.error || "no email yet"}). Enter it from your email and press Submit.` }); return { stop: true, note: `security code: ${r?.error || "no email"}`, say: `could not get the security code (${r?.error || "no email yet"}). Enter it from your email and press Submit.` }; }
          const shown = ui ? ui({ state: "typing", code: r.code, stepMs: STEP_MS }) : null;
          const put = await safe(() => b.code.enter(r.code, { stepMs: STEP_MS }), { ok: false });
          await shown;
          if (!put?.ok) { ui?.({ state: "failed", code: r.code, text: "Could not type the code. Enter it and press Submit." }); return { stop: true, note: `security code: ${put?.error || "could not enter it"}`, say: "could not type the security code. Enter it and press Submit." }; }
          if (ui) ui({ state: "done", code: r.code }); else say("security code entered, submitting…");
          await sleep(700);
          const again = b.button();
          if (again) { clickedAt = Date.now(); await press(again); }
          // The code box can stay up for a few seconds while the board posts:
          // wait for it to go (or the thank-you) before calling it open again.
          for (let k = 0; k < 12; k++) {
            await sleep(1000);
            if (!await safe(() => b.code.needed(), false)) break;
            if (await isDone()) return { done: true };
          }
          t0 = Date.now();
          continue;
        }
        const waited = Date.now() - t0;
        if (waited < 6000) continue;
        const errs = await safe(() => b.errors(), []);
        const formSaid = errs.filter((e) => e.form).map((e) => e.text).filter(Boolean).join("; ");
        if (SPAM.test(formSaid)) return { stop: true, note: `${b.name} spam check: ${formSaid}`, say: `${b.name}'s spam check turned this one away: "${formSaid}". Press Submit yourself.`, errs };
        if (errs.some((e) => !e.form)) return { errs };
        // No answer yet: keep waiting only while the application is on its way.
        if (waited >= (b.quietMs || 30000) && !(b.sending && await safe(() => b.sending(), false))) return { errs };
      }
      return { errs: await safe(() => b.errors(), []) };
    }

    for (let round = 0; round < PRESSES; round++) {
      const btn = b.button();
      if (!btn) {
        if (await isDone()) return recordDone();
        say("could not find the Submit button. Scroll down and press it.");
        return { status: "needs_attention", note: `could not find ${b.name}'s Submit button` };
      }
      say(round ? `submitting again (try ${round + 1} of ${PRESSES})…` : "submitting…");
      glide(btn);
      // A last pause before Submit (the review has just passed the form). 2026-12-10: 3 to 8 s → 1 to 2 s; the
      // 131 Ashby and 90 Greenhouse applications that were opened and submitted within 30 s all went through.
      await sleep(1000 + Math.random() * 1000);
      await send({ type: "AUTO_SUBMITTING" }); // the runner watches for the thank-you page
      if (!pressedAt) pressedAt = Date.now();
      await press(btn);
      const w = await watch();
      if (w.done || await isDone()) return recordDone();
      await safe(() => b.afterWatch?.(round), null);
      const errs = w.errs || [];
      last = { errs, formSaid: errs.filter((e) => e.form).map((e) => e.text).filter(Boolean).join("; ") };
      log(`press ${round + 1}:`, errs);
      if (w.stop) return finish(w.note, w.say);
      if (round === PRESSES - 1) break;

      // Never a second press after one the board accepted: the page's own
      // network reply (content/ashby-net.js) says whether it went through.
      // Checked before any repair (2026-12-05: a refill or rescue that "fixed"
      // a field after an accepted press sent the form again).
      if (acceptedSincePress()) { say(`${b.name} accepted the application.`); return recordDone(); }
      if (netState().pending) {
        say(`${b.name} is still sending the application…`);
        for (let k = 0; k < 15 && netState().pending; k++) await sleep(1000);
        if (await isDone() || acceptedSincePress()) return recordDone();
      }

      // Repair: what the board dropped first, then the AI on every flagged or empty field.
      let fixed = b.refill ? await safe(() => b.refill(), 0) : 0;
      const targets = new Map(); // label -> the form's words
      for (const e of errs) if (!e.form && e.label && !targets.has(e.label)) targets.set(e.label, e.text || "");
      for (const l of await safe(() => b.empty(), [])) if (l && !targets.has(l)) targets.set(l, "");
      // Fields the form names only in its banner ("Your form needs corrections:
      // Missing entry for required field: Which state, province, or region do
      // you currently live in?", Crusoe on Ashby, 2026-11-13): the AI gets each
      // with the form's own words, like a field's error.
      for (const m of String(last.formSaid || "").matchAll(/(?:missing entry for required field|required field missing|please (?:fill out|complete|answer)(?: the)? (?:field|question)?|is required):?\s*([^;]+?)(?=\s*(?:missing entry for required field|required field missing|;|$))/gi)) {
        const l = String(m[1] || "").replace(/^[\s:-]+|[\s.]+$/g, "").trim();
        if (l && l.length > 3 && l.length < 300 && !targets.has(l) && !/^(field|question)s?$/i.test(l)) targets.set(l, `The form says: Missing entry for required field: ${l}`);
      }
      for (const l of [...targets.keys()]) if (isFile(l)) targets.delete(l);
      if (window.__jwRescue && !approved) {
        for (const [label, text] of [...targets].slice(0, 10)) {
          say(`asking AI to fix: ${label}`);
          const r = await safe(() => window.__jwRescue(label, { ...meta, error: text || "This field is required.", force: true }), null);
          log("repair:", label, text, r);
          if (r?.ok) { fixed++; answersLog[`rescue:${label}`] = { label, answer: r.answer || "(AI rescue)", type: "ai-rescue", source: "ai" }; }
          else if (r?.why || r?.error) rescueWhy.set(label, String(r.why || r.error).slice(0, 160));
        }
      }
      if (fixed) { say(`fixed ${fixed} field${fixed === 1 ? "" : "s"}, submitting again…`); continue; }
      // Nothing to fix: one plain extra press (Applied Intuition took the same form on the second).
      if (acceptedSincePress() || await isDone()) { say(`${b.name} accepted the application.`); return recordDone(); }
      if (!extraPress && !targets.size && !netState().pending) { extraPress = true; say(`${b.name} did not confirm; trying Submit once more…`); continue; }
      break;
    }
    return finish();

    async function finish(note = "", text = "") {
      // Why each field is still empty: the form's words, then the AI rescue's reason.
      const said = (l) => {
        const t = fields.find((e) => (e.label || e.path) === l)?.text || "the form still marks it";
        return rescueWhy.has(l) ? `${t}. AI: ${rescueWhy.get(l)}` : t;
      };
      const fields = last.errs.filter((e) => !e.form);
      const left = [...new Set([...fields.map((e) => e.label || e.path), ...await safe(() => b.empty(), [])])].filter(Boolean);
      const list = left.length ? left : (b.needs || []);
      const needsAttention = [
        ...list.map((l) => ({ label: l, path: fields.find((e) => (e.label || e.path) === l)?.path || "", note: `after Submit: ${said(l)}` })),
        ...(last.formSaid ? [{ label: "form", path: "", note: `after Submit: ${last.formSaid}` }] : []),
      ];
      b.ledger("filled", { answersLog, needsAttention, reasons: await safe(() => b.reasons?.(), []), ...seen }).catch?.(() => {});
      if (list.length && window.__jwLearnManual) window.__jwLearnManual(list, meta);
      watchForHand();
      if (text) say(text);
      else if (list.length) say(`${b.name} did not accept it. These need you, then press Submit:`, list);
      else say(`${b.name} did not accept the submission${last.formSaid ? `: ${last.formSaid}` : ""}. Check the form and press Submit.`);
      return {
        status: "needs_attention",
        note: note || (list.length ? `${b.name} flagged: ${list.slice(0, 4).join("; ")}` : `${b.name} did not accept the submission${last.formSaid ? `: ${last.formSaid}` : " (no message shown)"}`),
      };
    }
  }
})();
