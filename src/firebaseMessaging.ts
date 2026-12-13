import { getMessaging, getToken, isSupported } from "firebase/messaging";
import { app } from "./firebase";

/**
 * This browser's push token, for the Settings page's notifications switch: null where the browser has no push
 * (isSupported), otherwise what Firebase Messaging returns. In a file of its own, so only that page downloads
 * Messaging.
 */
export async function getPushToken(vapidKey: string | undefined): Promise<string | null> {
  if (!(await isSupported())) return null;
  return getToken(getMessaging(app), { vapidKey });
}
