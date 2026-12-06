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

const BTN_LABEL = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#0f766e"/><path d="M18 8v10a5.5 5.5 0 0 1-11 0" fill="none" stroke="#fff" stroke-width="3.25" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="9" r="2.75" fill="#5eead4"/></svg> Sign in with JobWatch';

$("btn-login").addEventListener("click", () => {
  // Just open the site — if already logged in, JW_AUTH fires and polling picks it up.
  // If not logged in, user logs in on the site and polling catches the sync.
  chrome.tabs.create({ url: "https://jobwatch.akashramasani.com" });
});

// ── Avatar: click → open JobWatch profile page ────────────────────────────────
$("avatar-initials").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://jobwatch.akashramasani.com/profile" });
});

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
    img.style.cssText = "width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;";
    img.onload = () => { av.textContent = ""; av.appendChild(img); av.style.background = "var(--surface-2)"; };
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

// ── Fill this page: run the universal filler in the active tab ───────────────
$("btn-fill-page").addEventListener("click", () => {
  const status = $("fill-status");
  status.style.color = "var(--text-2)";
  status.textContent = "Starting…";
  chrome.runtime.sendMessage({ type: "FILL_THIS_PAGE" }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      status.style.color = "var(--error)";
      status.textContent = chrome.runtime.lastError?.message || res?.error || "Could not start on this page.";
      return;
    }
    status.style.color = "var(--success)";
    status.textContent = "JobWatch is filling the form. Watch the banner at the top of the page.";
  });
});

// ── Auto-apply: start / stop and live status ─────────────────────────────────
function renderAuto(st) {
  if (!st) return;
  document.getElementById("screen-profile")?.classList.remove("auto-loading");
  const pill = $("auto-pill");
  const paused = st.pausedUntil > Date.now();
  const until = paused ? new Date(st.pausedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  $("auto-pause").style.display = paused ? "none" : "flex";
  $("btn-auto-resume").style.display = paused ? "block" : "none";
  $("btn-auto-resume").textContent = paused ? `Stopped until ${until} · Resume now` : "Resume now";
  pill.textContent = paused ? "Stopped" : st.on ? (st.aiDownSince && !st.current ? "Paused" : st.current ? "Applying" : st.idle ? "Waiting" : "On") : "Off";
  pill.className = `auto-pill${paused ? " warn" : st.on ? " on" : ""}`;
  const running = st.running || (st.current ? [st.current] : []);
  $("auto-line").textContent = paused
    ? `Stopped until ${until}: no new job starts until then${running.length ? `; ${running.length} already running will finish (${running.map((j) => j.companyName).join(", ")})` : ""}. New jobs wait in the queue.`
    : st.aiDownSince && !running.length
    ? `Paused since ${new Date(st.aiDownSince).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}: the AI is out of credits, so there are no tailored resumes or AI answers. Add credits at console.anthropic.com; JobWatch checks every 15 minutes and carries on by itself.`
    : running.length
    ? `Now applying to ${running.length}: ${running.map((j) => j.companyName).join(", ")}`
    : st.on && st.idle ? `All caught up. Watching for new jobs: each one starts within a minute of appearing.${st.retrying ? ` ${st.retrying} failed job${st.retrying === 1 ? "" : "s"} will retry on ${st.retrying === 1 ? "its" : "their"} own.` : ""}`
    : st.on ? "Waiting a moment before the next job…" : "Applies to every Ashby, Greenhouse, Lever, Workday and Rippling job on your Jobs page, newest first and best match first, with a resume tailored to each role. Always on while the browser is open: it keeps the computer awake and starts on a new job within a minute of it appearing on your Jobs page.";
  const failed = (st.needs || 0) + (st.errors || 0);
  $("btn-auto-retry").style.display = failed ? "block" : "none";
  $("btn-auto-retry").textContent = `Retry ${failed} failed job${failed === 1 ? "" : "s"}`;
  $("auto-reasons").style.display = st.reasons ? "block" : "none";
  $("auto-reasons").textContent = st.reasons ? `Stopped today by: ${st.reasons}.` : "";
  // The same counts as the Applications page (Needs attention = Needs you + Errors).
  const cells = [["Submitted (24 h)", st.submitted], ...(st.review ? [["Ready to submit", st.review]] : []), ...(st.ledgerRetrying ? [["Retrying", st.ledgerRetrying]] : []), ["Needs you", st.needs], ["Errors", st.errors], ["Left", st.left ?? "–"]];
  $("auto-stats").style.gridTemplateColumns = `repeat(${cells.length}, 1fr)`;
  $("auto-stats").innerHTML = cells
    .map(([k, v]) => `<div><b>${v ?? 0}</b><span>${k}</span></div>`).join("");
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
    $("gmail-pill").textContent = res.connected ? "Connected" : "Not connected";
    $("gmail-pill").className = `auto-pill${res.connected ? " on" : ""}`;
    const mismatch = res.connected && res.profileEmail && res.profileEmail.toLowerCase() !== res.email.toLowerCase();
    // Connected: just the pill and Reconnect (the saved client ID stays in the hidden input).
    $("gmail-setup").style.display = res.connected ? "none" : "";
    $("gmail-status").style.color = mismatch ? "var(--warning-text)" : "";
    $("gmail-status").textContent = mismatch ? `Connected to ${res.email}, but applications use ${res.profileEmail}. Reconnect with ${res.profileEmail}, or change the email on your Profile page.` : "";
    $("btn-gmail").textContent = res.connected ? "Reconnect Gmail" : "Connect Gmail";
}
function refreshGmail() {
  chrome.runtime.sendMessage({ type: "GMAIL_STATUS" }, (res) => {
    if (!res?.ok) return;
    liveSeen.gmail = true;
    renderGmail(res);
    saveCache({ gmail: res });
  });
}
$("btn-gmail").addEventListener("click", () => {
  $("gmail-status").textContent = "Opening Google sign-in…";
  chrome.runtime.sendMessage({ type: "GMAIL_CONNECT", clientId: $("gmail-client").value }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) { $("gmail-status").style.color = "var(--error)"; $("gmail-status").textContent = chrome.runtime.lastError?.message || res?.error || "Could not connect Gmail."; return; }
    $("gmail-status").style.color = "";
    refreshGmail();
  });
});
refreshGmail();

// ── Workday: one password for every company's account ────────────────────────
function renderWorkday(res) {
    $("wd-pill").textContent = res.set ? "On" : "Off";
    $("wd-pill").className = `auto-pill${res.set ? " on" : ""}`;
    $("wd-password").placeholder = res.set ? "Saved. Type a new one to change it" : "Workday password (16+ characters)";
    const email = res.email || res.profileEmail;
    if (!$("wd-email").value && document.activeElement !== $("wd-email")) $("wd-email").value = email;
    if ($("wd-status").dataset.msg) return;
    // Workday's verification and reset emails are read from the connected Gmail.
    const other = res.gmailEmail && email && res.gmailEmail.toLowerCase() !== email.toLowerCase();
    $("wd-status").style.color = other ? "var(--warning-text)" : "";
    $("wd-status").textContent = other ? `Gmail is connected to ${res.gmailEmail}, but Workday uses ${email}: its verification and reset emails would not be found. Use the same address for both.`
      : res.set ? `Accounts made or signed in: ${res.accounts}.` : "Off: Workday jobs are skipped until a password is saved.";
}
function refreshWorkday() {
  chrome.runtime.sendMessage({ type: "WORKDAY_STATUS" }, (res) => {
    if (!res?.ok) return;
    liveSeen.workday = true;
    renderWorkday(res);
    saveCache({ workday: res });
  });
}
$("btn-wd-save").addEventListener("click", () => {
  const password = $("wd-password").value;
  const email = $("wd-email").value.trim();
  if (!password && !email) return;
  chrome.runtime.sendMessage({ type: "WORKDAY_SET", password, email }, (res) => {
    const st = $("wd-status");
    st.dataset.msg = "1";
    st.style.color = res?.ok ? "var(--success)" : "var(--error)";
    st.textContent = res?.ok ? "Saved. Every Workday account uses this email and password." : (res?.error || chrome.runtime.lastError?.message || "Could not save.");
    if (res?.ok) $("wd-password").value = "";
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
