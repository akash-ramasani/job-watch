"use strict";
// What device a sign-in came from, for Login history and the one-computer-plus-one-phone rule (registerSession).
// The user-agent alone lies: iPhone and iPad Safari can say "Macintosh" (desktop-site mode, iPad's default), Chrome
// freezes macOS at 10_15_7 and Windows 11 says "Windows NT 10.0". The page therefore also sends what the browser
// itself reports (lib/deviceInfo.ts): touch points, screen size, client hints (model, platform version), and a
// device id kept in the browser across sign-outs, so a second sign-in on the same device replaces its own session.

const str = (v, n = 80) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

/** Only the expected fields, each short: the body comes from the page. */
function cleanClient(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  const ua = d.uaData && typeof d.uaData === "object" ? d.uaData : {};
  const screen = d.screen && typeof d.screen === "object" ? d.screen : {};
  return {
    deviceId: /^[a-z0-9-]{8,64}$/i.test(String(d.deviceId || "")) ? String(d.deviceId) : "",
    touch: num(d.touch),
    screen: { w: num(screen.w), h: num(screen.h), dpr: num(screen.dpr) },
    viewportWidth: num(d.viewportWidth),
    platform: str(d.platform, 40),
    timezone: str(d.timezone, 60),
    language: str(d.language, 20),
    cores: num(d.cores),
    memory: num(d.memory),
    standalone: d.standalone === true,
    uaData: {
      platform: str(ua.platform, 30),
      platformVersion: str(ua.platformVersion, 30),
      model: str(ua.model, 60),
      mobile: ua.mobile === true,
      browsers: Array.isArray(ua.browsers)
        ? ua.browsers.slice(0, 8).map((b) => ({ brand: str(b?.brand, 40), version: str(b?.version, 30) })).filter((b) => b.brand)
        : [],
    },
  };
}

const major = (v) => String(v || "").split(/[._]/)[0] || "";
const dotted = (v) => String(v || "").replace(/_/g, ".").split(".").slice(0, 2).join(".").replace(/\.0$/, "");

/**
 * { browser, browserVersion, os, osVersion, deviceType: Desktop|Mobile|Tablet|Extension, model, label, fingerprint }.
 * `extension` is true when the caller already knows the request came from the browser extension.
 */
function describeDevice(userAgent, rawClient, { extension = false } = {}) {
  const ua = String(userAgent || "");
  const c = cleanClient(rawClient);
  const hints = c.uaData;
  const short = c.screen.w && c.screen.h ? Math.min(c.screen.w, c.screen.h) : null;
  const touch = c.touch || 0;

  // ── OS and device kind ──
  let os = "Unknown OS", osVersion = "", deviceType = "Desktop", model = "";
  const appleTouch = /macintosh|mac os x/i.test(ua) && touch > 1; // an iPhone/iPad asking for the desktop site
  if (/iphone|ipod/i.test(ua) || (appleTouch && short && short < 600)) {
    os = "iOS"; deviceType = "Mobile"; model = "iPhone";
  } else if (/ipad/i.test(ua) || appleTouch) {
    os = "iPadOS"; deviceType = "Tablet"; model = "iPad";
  } else if (/android/i.test(ua) || /android/i.test(hints.platform)) {
    os = "Android";
    const m = ua.match(/Android\s[\d.]+;\s*([^;)]+?)(?:\sBuild\/[^;)]*)?[;)]/i);
    model = hints.model || (m && !/^(k|linux|u|wv)$/i.test(m[1].trim()) ? m[1].trim() : "");
    deviceType = hints.mobile || /mobile/i.test(ua) ? "Mobile" : "Tablet";
  } else if (/windows/i.test(ua) || /windows/i.test(hints.platform)) {
    // Client hints: Windows 11 reports platformVersion 13 or higher; the user-agent says 10 for both.
    const pv = Number(major(hints.platformVersion));
    os = pv >= 13 ? "Windows 11" : pv > 0 ? "Windows 10" : "Windows";
  } else if (/cros/i.test(ua) || /chrome os/i.test(hints.platform)) {
    os = "ChromeOS";
  } else if (/mac os x|macintosh/i.test(ua) || /macos/i.test(hints.platform)) {
    os = "macOS";
  } else if (/linux/i.test(ua) || /linux/i.test(hints.platform)) {
    os = "Linux";
  }
  if (os === "iOS" || os === "iPadOS") {
    const m = ua.match(/(?:iPhone|CPU) OS (\d+[_\d]*)/i) || ua.match(/Version\/(\d+(?:\.\d+)?)/i);
    osVersion = m ? dotted(m[1]) : "";
  } else if (os === "Android") {
    osVersion = major(hints.platformVersion) || (ua.match(/Android\s([\d.]+)/i) || [])[1] || ""; // Chrome freezes the user-agent at "Android 10"
  } else if (os === "macOS") {
    const pv = hints.platformVersion; // Chromium only; the user-agent's 10_15_7 is frozen
    osVersion = pv ? dotted(pv) : "";
  }
  // No user-agent signal at all: a small touch screen is a phone, a larger one a tablet.
  if (deviceType === "Desktop" && os === "Unknown OS" && touch > 1 && short) deviceType = short < 600 ? "Mobile" : "Tablet";

  // ── Browser ──
  const brand = (re) => hints.browsers.find((b) => re.test(b.brand));
  let browser = "Unknown browser", browserVersion = "";
  const pick = (name, re) => { browser = name; browserVersion = major((ua.match(re) || [])[1]); };
  if (/edg(?:e|a|ios)?\//i.test(ua)) pick("Edge", /edg(?:e|a|ios)?\/([\d.]+)/i);
  else if (/opr\/|opera/i.test(ua)) pick("Opera", /(?:opr|opera)\/([\d.]+)/i);
  else if (/samsungbrowser/i.test(ua)) pick("Samsung Internet", /samsungbrowser\/([\d.]+)/i);
  else if (/firefox|fxios/i.test(ua)) pick("Firefox", /(?:firefox|fxios)\/([\d.]+)/i);
  else if (/crios/i.test(ua)) pick("Chrome", /crios\/([\d.]+)/i);
  else if (brand(/brave/i)) { browser = "Brave"; browserVersion = major(brand(/brave/i).version); }
  else if (/chrome\//i.test(ua)) pick("Chrome", /chrome\/([\d.]+)/i);
  else if (/safari\//i.test(ua)) pick("Safari", /version\/([\d.]+)/i);
  const fullVersion = brand(new RegExp(`^(google |microsoft )?${browser}$`, "i"));
  if (fullVersion) browserVersion = major(fullVersion.version) || browserVersion;

  if (extension || /chrome-extension|moz-extension/i.test(ua)) deviceType = "Extension";

  const osText = `${os}${osVersion ? " " + osVersion : ""}`;
  const label = `${browser}${browserVersion ? " " + browserVersion : ""} on ${model ? `${model} (${osText})` : osText}`;

  // The same browser on the same device gives the same fingerprint, also when its stored id was cleared.
  const crypto = require("crypto");
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify([
    os, browser, model, c.screen.w, c.screen.h, c.screen.dpr, touch, c.cores, c.memory, c.timezone, c.platform,
  ])).digest("hex").slice(0, 16);

  return { browser, browserVersion, os, osVersion, deviceType, model, label, fingerprint, deviceId: c.deviceId, client: c };
}

/** Is this network a privacy relay (iCloud Private Relay, a VPN), so its city is only roughly where the person is? */
function relayName(geo) {
  const text = `${geo?.isp || ""} ${geo?.org || ""} ${geo?.as || ""}`;
  if (/icloud private relay|apple/i.test(text)) return "iCloud Private Relay";
  if (/cloudflare/i.test(text)) return "Cloudflare WARP";
  if (geo?.proxy) return "VPN or proxy";
  return "";
}

module.exports = { describeDevice, cleanClient, relayName };
