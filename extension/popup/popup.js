const $ = (id) => document.getElementById(id);

function showScreen(name) {
  const login   = $("screen-login");
  const profile = $("screen-profile");
  const current = name === "login" ? login : profile;
  const other   = name === "login" ? profile : login;

  // Exit the current visible screen
  if (other.classList.contains("active")) {
    other.classList.add("exit");
    setTimeout(() => {
      other.classList.remove("active", "exit");
      other.style.display = "none";
    }, 180);
  } else {
    other.classList.remove("active");
    other.style.display = "none";
  }

  // Enter the new screen after a tiny gap
  setTimeout(() => {
    current.style.display = "block";
    // Force reflow so animation restarts cleanly
    void current.offsetWidth;
    current.classList.remove("exit");
    current.classList.add("active");
  }, other.classList.contains("active") ? 100 : 0);
}

function setHeaderSub(text) { $("header-sub").textContent = text; }

// ── Boot: the last state at once, then the live one ─────────────────────────
// The popup used to stay blank until the background answered GET_USER (a token
// refresh and a Firestore read) and then show "Off" until AUTO_STATUS came back
// (a server call): it read as slow next to NamePaste, which reads storage
// directly. Now the last profile and counts (jwPopupCache) are drawn from
// storage in the first frame, and the live answers replace them quietly.
const POPUP_CACHE = "jwPopupCache";
// One copy in memory, written whole: GET_USER, AUTO_STATUS, GMAIL_STATUS and
// WORKDAY_STATUS all answer at once, and separate read-merge-writes lost one
// another's parts. It belongs to one account (cache.uid): a part is kept only
// while that account is still the one signed in, so another account's counts,
// Gmail or Workday never show after a switch (review, 2026-12-05).
let cache = null;
function saveCache(patch) {
  chrome.storage.local.get("jwUid", (r) => {
    const uid = r?.jwUid;
    if (!uid) return;
    if (patch.uid && patch.uid !== uid) return; // an answer for the account before
    if (!cache || cache.uid !== uid) {
      // Only the profile of this account starts a new copy; a status alone
      // waits until GET_USER has named the account.
      if (!patch.user) return;
      cache = { uid };
    }
    cache = { ...cache, ...patch, uid, at: Date.now() };
    chrome.storage.local.set({ [POPUP_CACHE]: cache });
  });
}
chrome.storage.local.get([POPUP_CACHE, "jwUid"], (r) => {
  const c = r?.[POPUP_CACHE];
  // Signed in but nothing saved yet (the first open): the layout with
  // placeholders now, not a blank popup until the background answers.
  if (r?.jwUid && !(c?.user && c.uid === r.jwUid)) {
    if (c) chrome.storage.local.remove(POPUP_CACHE); // another account's
    if (!shownProfile) { showScreen("profile"); setHeaderSub("Loading…"); }
    document.body.classList.add("loaded");
    return;
  }
  if (c?.user && c.uid && c.uid === r.jwUid) {
    if (!cache) cache = c;
    // GET_USER may have answered first: the live profile stays.
    if (!shownProfile) renderProfile(c.user, c.uid);
    if (c.status && !liveSeen.status) renderAuto(c.status);
    if (c.gmail && !liveSeen.gmail) renderGmail(c.gmail);
    if (c.workday && !liveSeen.workday) renderWorkday(c.workday);
  }
});
// Parts already drawn from a live answer: the saved copy never draws over them.
const liveSeen = { status: false, gmail: false, workday: false };
/** Back to the login screen: the next sign-in, even of the same account, draws the profile again. */
function showLogin() {
  shownProfile = "";
  if (authValidityPoller) { clearInterval(authValidityPoller); authValidityPoller = null; }
  showScreen("login");
  renderLogin();
  setHeaderSub("Sign in to continue");
  $("avatar-initials").style.display = "none";
  document.body.classList.add("loaded");
}
chrome.runtime.sendMessage({ type: "GET_USER" }, (response) => {
  if (response?.ok && response.userDoc) {
    const u = response.userDoc;
    saveCache({ uid: response.uid, user: { fullName: u.fullName || "", firstName: u.firstName || "", lastName: u.lastName || "", avatarUrl: u.avatarUrl || "" } });
    renderProfile(u, response.uid);
  } else {
    chrome.storage.local.remove(POPUP_CACHE);
    cache = null;
    showLogin();
    // Poll immediately — if the web app tab is open and user is logged in,
    // JW_AUTH will fire and we'll auto-transition without any button click.
    startAuthPolling();
  }
});

// ── Sign-in: open tab + poll until JW_AUTH syncs tokens ─────────────────────
let authPoller = null;

function startAuthPolling() {
  if (authPoller) return;
  let attempts = 0;
  const MAX = 40;

  // Shimmer the button to show active sync state
  const btn = $("btn-login");
  if (btn) btn.classList.add("btn-syncing");

  authPoller = setInterval(() => {
    attempts++;
    chrome.runtime.sendMessage({ type: "GET_USER" }, (response) => {
      if (response?.ok && response.userDoc) {
        clearInterval(authPoller);
        authPoller = null;
        if (btn) btn.classList.remove("btn-syncing");
        const u = response.userDoc;
        saveCache({ uid: response.uid, user: { fullName: u.fullName || "", firstName: u.firstName || "", lastName: u.lastName || "", avatarUrl: u.avatarUrl || "" } });
        renderProfile(u, response.uid);
        // Signed in again (perhaps as someone else): the live state replaces what showed.
        refreshAuto(); refreshGmail(); refreshWorkday();
      } else if (attempts >= MAX) {
        clearInterval(authPoller);
        authPoller = null;
        if (btn) { btn.classList.remove("btn-syncing"); btn.innerHTML = BTN_LABEL; btn.disabled = false; }
        setHeaderSub("Sign in to continue");
      }
    });
  }, 1500);
}

// ── The site, in the tab that already has it ─────────────────────────────────
const SITE = "https://jobwatch.akashramasani.com";
/** JobWatch's tabs in this browser, the one being looked at first. */
async function siteTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: `${SITE}/*` });
    return (tabs || []).sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
  } catch (_) { return []; }
}
/** Open a page of the site: in its own tab when it has one (brought to the front), else in a new tab. */
async function openSite(path) {
  const [tab] = await siteTabs();
  if (!tab) { chrome.tabs.create({ url: `${SITE}${path}` }); return; }
  chrome.tabs.update(tab.id, { active: true, url: `${SITE}${path}` });
  if (tab.windowId != null && chrome.windows?.update) chrome.windows.update(tab.windowId, { focused: true });
}

// Signed out. With JobWatch already open in a tab the button says "Sign in" and takes that tab to the sign-in page
// ("Open JobWatch" made no sense while looking at JobWatch, 2026-12-11); with no tab it opens the sign-in page.
let BTN_LABEL = "Open JobWatch";
async function renderLogin() {
  const open = (await siteTabs()).length > 0;
  BTN_LABEL = open ? "Sign in" : "Open JobWatch";
  const btn = $("btn-login");
  if (btn) btn.textContent = BTN_LABEL;
  const text = $("signin-text");
  if (text) text.innerHTML = open
    ? "JobWatch is open in this browser. <strong>Sign in</strong> there and the extension connects by itself."
    : "Sign in at <strong>jobwatch.akashramasani.com</strong> and the extension picks it up by itself.";
}
renderLogin();

$("btn-login").addEventListener("click", () => {
  // The site's sign-in page: once signed in there, JW_AUTH fires and the polling below picks it up. A tab that is
  // signed in already goes straight on to the dashboard and connects at once.
  openSite("/login");
});

// ── Avatar: opens the Profile page ────────────────────────────────────────────
$("avatar-initials").addEventListener("click", () => openSite("/profile"));
$("avatar-initials").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSite("/profile"); } });

// ── Render profile ─────────────────────────────────────────────────────────────
// Feeds are shared and managed by the admin only.
const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";

let shownProfile = "";
function renderProfile(userDoc, uid) {
  // Drawn already from the saved copy: only what changed is updated, so the
  // live answer never replays the screen and avatar animations.
  const sig = JSON.stringify([uid, userDoc.fullName, userDoc.firstName, userDoc.lastName, userDoc.avatarUrl]);
  if (shownProfile === sig) return;
  const first = !shownProfile || !$("screen-profile").classList.contains("active");
  shownProfile = sig;
  if (first) showScreen("profile");
  setHeaderSub("Ready to apply");
  const isAdmin = uid === ADMIN_UID;
  $("member-note").style.display = isAdmin ? "none" : "block";

  const name = userDoc.fullName || `${userDoc.firstName || ""} ${userDoc.lastName || ""}`.trim() || "User";

  // Avatar pop-in
  const parts = name.split(" ");
  const av = $("avatar-initials");
  const initials = (parts[0]?.[0] || "") + (parts[1]?.[0] || "");
  av.textContent = initials;
  // The same picture as the web app (users/{uid}.avatarUrl); initials if it won't load.
  if (/^https:\/\//.test(userDoc.avatarUrl || "")) {
    const img = document.createElement("img");
    img.alt = name;
    img.draggable = false;
    img.onload = () => { av.textContent = ""; av.appendChild(img); };
    img.onerror = () => { av.textContent = initials; };
    img.src = userDoc.avatarUrl;
  }
  if (first) {
    av.classList.remove("avatar-pop");
    void av.offsetWidth; // reflow to restart animation
    av.classList.add("avatar-pop");
  }
  av.style.display = "flex";

  startAuthValidityCheck();
  document.body.classList.add("loaded");
}

// ── Auth validity check: auto-logout when web app session ends ──────────────
let authValidityPoller = null;

function startAuthValidityCheck() {
  if (authValidityPoller) clearInterval(authValidityPoller);
  authValidityPoller = setInterval(() => {
    chrome.runtime.sendMessage({ type: "GET_USER" }, (response) => {
      if (!response?.ok) {
        // Tokens gone (JW_LOGOUT was received) — switch back to login
        showLogin();
        startAuthPolling();
      } else if (response.userDoc && response.uid) {
        // Another account signed in on the web app meanwhile: its profile now.
        const switched = cache && cache.uid !== response.uid;
        if (switched) {
          const u = response.userDoc;
          saveCache({ uid: response.uid, user: { fullName: u.fullName || "", firstName: u.firstName || "", lastName: u.lastName || "", avatarUrl: u.avatarUrl || "" } });
        }
        renderProfile(response.userDoc, response.uid);
        if (switched) { refreshAuto(); refreshGmail(); refreshWorkday(); }
      }
    });
  }, 10_000); // check every 10 seconds
}


// ── Auto-apply: start / stop and live status ─────────────────────────────────
function renderAuto(st) {
  if (!st) return;
  document.getElementById("screen-profile")?.classList.remove("auto-loading");
  const pill = $("auto-pill");
  const paused = st.pausedUntil > Date.now();
  const until = paused ? new Date(st.pausedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  $("auto-pause").style.display = paused ? "none" : "flex";
  $("btn-auto-resume").style.display = paused ? "block" : "none";
  $("btn-auto-resume").textContent = "Resume now";
  pill.textContent = paused ? "Paused" : st.on ? (st.aiDownSince && !st.current ? "No credits" : st.current ? "Applying" : st.idle ? "Watching" : "On") : "Off";
  pill.className = `auto-pill${paused || (st.on && st.aiDownSince && !st.current) ? " warn" : st.on ? " on" : ""}`;
  const running = st.running || (st.current ? [st.current] : []);
  const names = running.map((j) => j.companyName).filter(Boolean).join(", ");
  // One short line; the whole of it on hover.
  const [short, long] = paused
    ? [`Until ${until}${running.length ? ` · ${running.length} finishing` : ""}`, `No new job starts until ${until}${running.length ? `; ${names} will finish` : ""}. New jobs wait in the queue.`]
    : st.aiDownSince && !running.length
    ? ["The AI is out of credits", `Since ${new Date(st.aiDownSince).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} there are no tailored resumes or AI answers. Add credits at console.anthropic.com; JobWatch checks every 15 minutes and carries on by itself.`]
    : running.length ? [`Applying to ${names || `${running.length} job${running.length === 1 ? "" : "s"}`}`, `Now applying to ${running.length}: ${names}`]
    : st.on && st.idle ? ["Watching for new jobs", "All caught up. A new job starts within seconds of being scored."]
    : st.on ? ["Starting the next job…", ""] : ["", ""];
  $("auto-line").textContent = short;
  $("auto-line").title = long;
  const failed = (st.needs || 0) + (st.errors || 0);
  $("btn-auto-retry").style.display = failed ? "block" : "none";
  $("btn-auto-retry").textContent = `Retry ${failed} failed`;
  $("auto-reasons").style.display = st.reasons ? "block" : "none";
  // The day's stop reasons are on the Applications page; the popup stays short.
  $("auto-reasons").textContent = "";
  // The same counts as the Applications page. One number leads; the rest are chips, and a zero is not shown.
  const n = (v) => Number(v) || 0;
  const chips = [
    [n(st.review), "ready", "amber", "Filled and waiting on Review for you to press Submit"],
    [n(st.needs), `need${n(st.needs) === 1 ? "s" : ""} you`, "amber", "Stopped on a question only you can answer"],
    [n(st.errors), `error${n(st.errors) === 1 ? "" : "s"}`, "red", "Stopped on an error; they are tried again later"],
    [n(st.ledgerRetrying), "retrying", "", "Will be tried again on their own"],
    [n(st.left), "queued", "", "On your Jobs page and not applied to yet"],
  ].filter(([v]) => v > 0);
  $("auto-stats").innerHTML = `<div class="hero" title="Applications submitted since midnight, as on the site"><b>${n(st.submitted)}</b><span>sent today</span></div><div class="chips">${
    chips.length ? chips.map(([v, k, c, t]) => `<span class="chip ${c}" title="${t}">${v} ${k}</span>`).join("") : '<span class="chip clear" title="Nothing is waiting on you">All clear</span>'}</div>`;
}
function refreshAuto() {
  chrome.runtime.sendMessage({ type: "AUTO_STATUS" }, (res) => {
    if (!res?.status) return;
    liveSeen.status = true;
    renderAuto(res.status);
    saveCache({ status: res.status });
  });
}
refreshAuto();
setInterval(refreshAuto, 3000);

// ── Gmail: connect once for Greenhouse security codes ────────────────────────
function renderGmail(res) {
    $("gmail-redirect").textContent = res.redirectUrl;
    if (res.clientId && !$("gmail-client").value) $("gmail-client").value = res.clientId;
    // Connected: the inbox shows on hover (or focus) over the badge, so the card stays short.
    const pill = $("gmail-pill");
    // Lapsed: Google refuses the saved sign-in (GMAIL_STATUS asks it). Said as it is, with the button to fix it.
    const lapsed = !!(res.connected && res.lapsed);
    pill.textContent = lapsed ? "Reconnect needed" : res.connected ? "Connected" : "Not connected";
    pill.className = `auto-pill${res.connected && !lapsed ? " on has-tip" : ""}`;
    if (res.connected && res.email && !lapsed) {
      const tip = document.createElement("span");
      tip.className = "pill-tip"; tip.setAttribute("role", "tooltip"); tip.textContent = res.email;
      pill.appendChild(tip);
      pill.tabIndex = 0; pill.setAttribute("aria-label", `Connected: ${res.email}`);
    } else { pill.removeAttribute("tabindex"); pill.removeAttribute("aria-label"); }
    const mismatch = res.connected && res.profileEmail && res.profileEmail.toLowerCase() !== res.email.toLowerCase();
    // Connected: just the pill and Reconnect (the saved client ID stays in the hidden input).
    $("gmail-setup").style.display = res.connected ? "none" : "";
    $("gmail-status").style.color = lapsed ? "#dc2626" : mismatch ? "#525700" : "";
    // Which inbox is connected, always shown once it is.
    // Only a problem is spelled out (a lapsed sign-in, a different inbox from the Profile's); the pill says Connected.
    const n = Number(res.waiting) || 0;
    $("gmail-status").textContent = lapsed
      ? `Google no longer accepts the saved sign-in to ${res.email}. Press Reconnect: until then the emails Workday, Oracle and Greenhouse send cannot be read${n ? `, and ${n} application${n === 1 ? " is" : "s are"} waiting on it` : ""}.`
      : mismatch ? `Connected to ${res.email}, but applications use ${res.profileEmail}. Reconnect with ${res.profileEmail}, or change the email on your Profile page.` : "";
    // Connected: the panel is one line (its tag and a small Reconnect); the full button is for connecting or reconnecting.
    const full = !res.connected || mismatch || lapsed;
    $("btn-gmail").style.display = full ? "" : "none";
    $("btn-gmail").textContent = res.connected ? "Reconnect" : "Connect Gmail";
    $("btn-gmail").className = `btn ${res.connected && !lapsed ? "btn-secondary" : "btn-primary"}`;
    $("btn-gmail-re").style.display = full ? "none" : "";
}
function refreshGmail() {
  chrome.runtime.sendMessage({ type: "GMAIL_STATUS" }, (res) => {
    if (!res?.ok) return;
    liveSeen.gmail = true;
    renderGmail(res);
    saveCache({ gmail: res });
  });
}
function connectGmail() {
  $("gmail-status").textContent = "Opening Google sign-in…";
  chrome.runtime.sendMessage({ type: "GMAIL_CONNECT", clientId: $("gmail-client").value }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) { $("gmail-status").style.color = "#dc2626"; $("gmail-status").textContent = chrome.runtime.lastError?.message || res?.error || "Could not connect Gmail."; return; }
    $("gmail-status").style.color = "";
    $("gmail-status").textContent = "";
    refreshGmail();
  });
}
$("btn-gmail").addEventListener("click", connectGmail);
$("btn-gmail-re").addEventListener("click", connectGmail);
refreshGmail();

// ── Workday: one password for every company's account ────────────────────────
function renderWorkday(res) {
    $("wd-pill").textContent = res.set ? "On" : "Off";
    $("wd-pill").className = `auto-pill${res.set ? " on" : ""}`;
    // The saved password, shown so it can be read and changed; not while the person is typing a new one.
    if (document.activeElement !== $("wd-password") && !$("wd-password").dataset.edited) { $("wd-password").value = res.password || ""; fitPassword(); }
    // Save shows once the password has been typed in or changed.
    $("btn-wd-save").style.display = $("wd-password").dataset.edited && $("wd-password").value ? "" : "none";
    // Only what to do is said: nothing once Gmail is connected.
    $("wd-email").textContent = res.gmailEmail ? "" : res.email ? "Connect Gmail above so Workday's emails can be read" : "Connect Gmail above first";
    if ($("wd-status").dataset.msg) return;
    $("wd-status").style.color = "";
    $("wd-status").textContent = "";
}
function refreshWorkday() {
  chrome.runtime.sendMessage({ type: "WORKDAY_STATUS" }, (res) => {
    if (!res?.ok) return;
    liveSeen.workday = true;
    renderWorkday(res);
    saveCache({ workday: res });
  });
}
/** A shown password is read whole: smaller type until it fits the box (14px down to 11px), and one still too long
 *  is written out in full on the line below. Hidden, the box is as it was. */
function fitPassword() {
  const box = $("wd-password"), full = $("wd-full");
  const shown = box.type === "text";
  box.classList.toggle("shown", shown);
  box.style.fontSize = "";
  full.classList.remove("on");
  full.textContent = "";
  if (!shown || !box.value) return;
  for (let px = 14; px >= 11 && box.scrollWidth > box.clientWidth; px -= 0.5) box.style.fontSize = `${px}px`;
  if (box.scrollWidth > box.clientWidth) { box.style.fontSize = ""; full.textContent = box.value; full.classList.add("on"); }
}
$("wd-password").addEventListener("input", () => {
  $("wd-password").dataset.edited = "1";
  $("btn-wd-save").style.display = $("wd-password").value ? "" : "none";
  fitPassword();
});
$("wd-password").addEventListener("keydown", (e) => { if (e.key === "Enter" && $("wd-password").dataset.edited) $("btn-wd-save").click(); });
$("wd-show").addEventListener("click", () => {
  const shown = $("wd-password").type === "text";
  $("wd-password").type = shown ? "password" : "text";
  $("wd-show").setAttribute("aria-pressed", String(!shown));
  $("wd-show").setAttribute("aria-label", shown ? "Show password" : "Hide password");
  $("wd-show").title = shown ? "Show password" : "Hide password";
  fitPassword();
});
$("btn-wd-save").addEventListener("click", () => {
  const password = $("wd-password").value;
  if (!password) return;
  chrome.runtime.sendMessage({ type: "WORKDAY_SET", password }, (res) => {
    const st = $("wd-status");
    st.dataset.msg = "1";
    st.style.color = res?.ok ? "#15803d" : "#dc2626";
    st.textContent = res?.ok ? "Saved" : (res?.error || chrome.runtime.lastError?.message || "Could not save.");
    if (res?.ok) { delete $("wd-password").dataset.edited; $("btn-wd-save").style.display = "none"; }
    setTimeout(() => { delete st.dataset.msg; st.style.color = ""; refreshWorkday(); }, 4000);
  });
});
refreshWorkday();

document.querySelectorAll("#auto-pause button").forEach((b) => b.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "AUTO_PAUSE", hours: Number(b.dataset.hours) }, () => setTimeout(refreshAuto, 200));
}));
$("btn-auto-resume").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "AUTO_PAUSE", hours: 0 }, () => setTimeout(refreshAuto, 200));
});
$("btn-auto-retry").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "AUTO_RETRY" }, () => setTimeout(refreshAuto, 300));
});

// A newer version is on disk but Edge still runs the old one (background.js selfUpdate).
(async () => {
  try {
    const disk = (await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json())?.version;
    const running = chrome.runtime.getManifest().version;
    if (!disk || disk === running) return;
    $("update-text").textContent = `JobWatch ${disk} is ready (running ${running}).`;
    $("update-bar").style.display = "block";
    $("update-btn").addEventListener("click", () => {
      const scheme = /Edg\//.test(navigator.userAgent) ? "edge" : "chrome";
      chrome.tabs.create({ url: `${scheme}://extensions/?id=${chrome.runtime.id}` });
    });
  } catch (_) { /* no bar */ }
})();
