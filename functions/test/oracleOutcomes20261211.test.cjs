// Oracle auto-apply runs that stop early (2026-12-11): 20 runs in ten minutes stayed "in progress" on the Applications
// page. Gmail's sign-in had lapsed (every PIN read failed: "interaction_required") and JPMorgan's bot check stopped
// the email step after eight applications in an hour. content/oracle.js now records each outcome; background.js
// waits out a lapsed Gmail and leaves a site whose bot check showed alone for hours.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { applyEvent } = require("../lib/apply/ledger.cjs");

const ext = (f) => fs.readFileSync(path.join(__dirname, "../../extension", f), "utf8");
const NOW = "2026-12-11T22:00:00.000Z";
const running = { status: "in_progress", formKey: "oracle|jpmc|1", startedAt: "2026-12-11T21:40:00.000Z", lastStartedAt: "2026-12-11T21:40:00.000Z", attempts: 1 };

test("a run that stops early leaves 'in progress': error, closed, needs you", () => {
  assert.equal(applyEvent(running, { event: "error", error: "the site's bot check stopped the email step" }, NOW).patch.status, "error");
  assert.equal(applyEvent(running, { event: "dismiss", reason: "the posting is closed" }, NOW).patch.status, "dismissed");
  const f = applyEvent(running, { event: "filled", needsAttention: [{ label: "The page", note: "identity check: no box" }] }, NOW).patch;
  assert.equal(f.status, "needs_attention");
  assert.equal(f.needsAttention[0].note, "identity check: no box");
});

test("oracle.js: every auto outcome is recorded before the result is sent; Gmail and bot-check notes", () => {
  const s = ext("content/oracle.js");
  assert.match(s, /recordOutcome\(status, String\(note \|\| ""\)\)\.catch\(\(\) => \{\}\)\.finally\(send\)/);
  assert.match(s, /interaction_required\|login_required/);
  assert.match(s, /site's bot check stopped the email step/);
  const b = ext("background.js");
  // The notes the background reads must be the ones oracle.js writes.
  const gmail = s.match(/const GMAIL_NOTE = "([^"]+)"/)[1];
  assert.match(gmail, new RegExp(b.match(/const ORC_GMAIL = \/(.+)\/;/)[1]));
  const blocked = new RegExp(b.match(/const ORC_BLOCKED = \/(.+)\/i;/)[1], "i");
  for (const n of ["CAPTCHA shown after the email step", "CAPTCHA shown", "the site's bot check stopped the email step (Error 500--Internal Server Error)"]) assert.match(n, blocked);
  assert.match("the site's rate limit: too many attempts, try again in 30 minutes", blocked);
  assert.doesNotMatch("the page did not load (Akamai)", blocked);
  // The site's own wait ("Try again in 30 minutes", UCSF) sets the pause and the retry.
  assert.match(s, /too many attempts\|maximum number of attempts/);
  assert.ok(b.includes("/try again in (\\d+) (minute|hour)s?/i"));
  assert.match(b, /retryAt: Date\.now\(\) \+ \(result\.retryInMs \|\|/);
  assert.match(b, /ORACLE_SITE_GAP_MS = 10 \* 60 \* 1000/);
});

test("oracle.js: entries the résumé import left unnamed are repaired on their page, before Submit", () => {
  const s = ext("content/oracle.js");
  const UNNAMED = new RegExp(s.match(/const UNNAMED = \/(.+)\/i;/)[1], "i");
  assert.match("Unnamed Major California State University East Bay 05/2026", UNNAMED);
  assert.doesNotMatch("Master of Science, Computer Science California State University East Bay", UNNAMED);
  assert.match(s, /if \(AUTO && !preFixed\.has\(sig\) && UNNAMED\.test\(document\.body\?\.innerText \|\| ""\)\)/);
  assert.match(s, /TO_FIX\.test\(el\.innerText \|\| ""\)/);
});

test("oracle.js: the entry that opens in place is found by its Save; Highest Education Level; easy-apply summaries", () => {
  const s = ext("content/oracle.js");
  assert.match(s, /const newSave = \[\.\.\.document\.querySelectorAll\("button, \[role=button\]"\)\]\.find\(\(b\) => visible\(b\) && isSave\(b\) && !savesBefore\.has\(b\)\)/);
  assert.match(s, /if \(\/highest\/\.test\(l\)\)/);
  assert.match(s, /Profile the site sent \(easy apply\)/);
  assert.match(s, /"Doctorate Degree"/);
});
