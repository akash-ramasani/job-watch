// What this browser reports about the device it runs on, sent with every sign-in (registerSession), where
// functions/lib/deviceInfo.cjs turns it into "Safari 18 on iPhone (iOS 18.2)". The user-agent alone cannot tell an
// iPhone in desktop-site mode from a Mac, or Windows 11 from 10; touch points, the screen and client hints can.
// The device id stays in this browser across sign-outs, so signing in again on the same device replaces its own
// session instead of another device's.

const DEVICE_KEY = "jw_device_id";

function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "";
  }
}

interface UADataValues {
  platform?: string;
  platformVersion?: string;
  model?: string;
  mobile?: boolean;
  fullVersionList?: { brand: string; version: string }[];
}
interface NavigatorUAData {
  platform?: string;
  mobile?: boolean;
  brands?: { brand: string; version: string }[];
  getHighEntropyValues?: (hints: string[]) => Promise<UADataValues>;
}

export interface ClientDevice {
  deviceId: string;
  touch: number;
  screen: { w: number; h: number; dpr: number };
  viewportWidth: number;
  platform: string;
  timezone: string;
  language: string;
  cores: number | null;
  memory: number | null;
  standalone: boolean;
  uaData: { platform: string; platformVersion: string; model: string; mobile: boolean; browsers: { brand: string; version: string }[] };
}

/** Everything the server uses to name the device; never throws, waits at most ~1s for client hints. */
export async function clientDevice(): Promise<ClientDevice> {
  const nav = navigator as Navigator & { userAgentData?: NavigatorUAData; deviceMemory?: number; standalone?: boolean };
  const uad = nav.userAgentData;
  let high: UADataValues = {};
  if (uad?.getHighEntropyValues) {
    try {
      high = await Promise.race([
        uad.getHighEntropyValues(["platform", "platformVersion", "model", "fullVersionList"]),
        new Promise<UADataValues>((resolve) => setTimeout(() => resolve({}), 1000)),
      ]);
    } catch {
      high = {};
    }
  }
  let timezone = "";
  try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
  return {
    deviceId: deviceId(),
    touch: nav.maxTouchPoints || 0,
    screen: { w: window.screen?.width || 0, h: window.screen?.height || 0, dpr: window.devicePixelRatio || 1 },
    viewportWidth: window.innerWidth,
    platform: nav.platform || "",
    timezone,
    language: nav.language || "",
    cores: nav.hardwareConcurrency || null,
    memory: nav.deviceMemory || null,
    standalone: nav.standalone === true || (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches),
    uaData: {
      platform: high.platform || uad?.platform || "",
      platformVersion: high.platformVersion || "",
      model: high.model || "",
      mobile: high.mobile ?? uad?.mobile ?? false,
      browsers: high.fullVersionList || uad?.brands || [],
    },
  };
}
