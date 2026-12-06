import { initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getAnalytics, isSupported as analyticsSupported, type Analytics } from "firebase/analytics";
import { getMessaging, isSupported as messagingSupported, type Messaging } from "firebase/messaging";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getFunctions, type Functions } from "firebase/functions";
import { getStorage, type FirebaseStorage } from "firebase/storage";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

export const app: FirebaseApp = initializeApp(firebaseConfig);
export const auth: Auth = getAuth(app);
export const db: Firestore = getFirestore(app);
export const functions: Functions = getFunctions(app, "us-central1");
export const storage: FirebaseStorage = getStorage(app);

// Live bindings: null until the async support checks below resolve (and always
// null on the server, where neither is available).
export let analytics: Analytics | null = null;
export let messaging: Messaging | null = null;

// App Check, Analytics and Messaging need a browser. This module is also
// evaluated on the server while Next.js prerenders, so they start only there.
if (typeof window !== "undefined") {
  // ── App Check (blocks headless browsers, terminal, server-side requests) ──
  // Requires VITE_RECAPTCHA_SITE_KEY in .env and App Check enabled in Firebase Console.
  // In dev, set self.FIREBASE_APPCHECK_DEBUG_TOKEN = true in DevTools console to bypass.
  const recaptchaSiteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
  if (recaptchaSiteKey) {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  }

  analyticsSupported().then((ok) => {
    if (ok) analytics = getAnalytics(app);
  });

  messagingSupported().then((ok) => {
    if (ok) messaging = getMessaging(app);
  });
}
