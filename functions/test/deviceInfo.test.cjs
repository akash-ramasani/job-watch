const test = require("node:test");
const assert = require("node:assert/strict");
const { describeDevice, relayName } = require("../lib/deviceInfo.cjs");

const MAC_SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";

test("an iPhone asking for the desktop site is an iPhone, not a Mac (Login history, 2026-12-09)", () => {
  const d = describeDevice(MAC_SAFARI, { touch: 5, screen: { w: 393, h: 852, dpr: 3 }, deviceId: "abc12345-0000" });
  assert.equal(d.deviceType, "Mobile");
  assert.equal(d.label, "Safari 18 on iPhone (iOS 18.2)");
  assert.equal(d.deviceId, "abc12345-0000");
});

test("an iPad in desktop mode is a tablet; a Mac without touch stays a computer", () => {
  assert.equal(describeDevice(MAC_SAFARI, { touch: 5, screen: { w: 1024, h: 1366 } }).deviceType, "Tablet");
  const mac = describeDevice(MAC_SAFARI, { touch: 0, screen: { w: 1512, h: 982 } });
  assert.equal(mac.deviceType, "Desktop");
  assert.equal(mac.label, "Safari 18 on macOS");
});

test("a narrow desktop window is still a computer", () => {
  const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
  const d = describeDevice(ua, { viewportWidth: 500, touch: 0, uaData: { platform: "macOS", platformVersion: "15.1.0" } });
  assert.equal(d.deviceType, "Desktop");
  assert.equal(d.label, "Edge 131 on macOS 15.1");
});

test("client hints name Windows 11 and the Android model", () => {
  const win = describeDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", { uaData: { platform: "Windows", platformVersion: "15.0.0" } });
  assert.equal(win.os, "Windows 11");
  const pixel = describeDevice("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36", { uaData: { platform: "Android", platformVersion: "14.0.0", model: "Pixel 8", mobile: true } });
  assert.equal(pixel.label, "Chrome 131 on Pixel 8 (Android 14)");
  assert.equal(pixel.deviceType, "Mobile");
});

test("a bad device id is dropped; the same device gives the same fingerprint", () => {
  const a = describeDevice(MAC_SAFARI, { deviceId: "<script>", touch: 0, screen: { w: 1512, h: 982 }, timezone: "America/Los_Angeles" });
  const b = describeDevice(MAC_SAFARI, { touch: 0, screen: { w: 1512, h: 982 }, timezone: "America/Los_Angeles" });
  assert.equal(a.deviceId, "");
  assert.equal(a.fingerprint, b.fingerprint);
});

test("iCloud Private Relay is named", () => {
  assert.equal(relayName({ isp: "Akamai Technologies, Inc.", org: "iCloud Private Relay" }), "iCloud Private Relay");
  assert.equal(relayName({ isp: "Comcast Cable" }), "");
});
