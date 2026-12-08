import { initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getFunctions, type Functions } from "firebase/functions";

// The parts of Firebase that every page needs: the app, sign-in, App Check and callable functions.
//
// The rest lives in files of its own, so a page that does not use a part does not download it (until 2026-12-09
// this file started all of them, and every visitor to the landing page downloaded the whole SDK):
//   - Firestore: ./firestore (the largest part, about 150 KB compressed). Code that every page loads reaches it
//     through lib/lazyFirestore instead, once someone is signed in.
//   - Storage: ./firebaseStorage.
//   - Messaging: ./firebaseMessaging.
//   - Analytics: started by lib/analytics once the page is idle.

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
export const functions: Functions = getFunctions(app, "us-central1");

// App Check needs a browser. This module is also evaluated on the server while Next.js prerenders, so it starts
// only there. It starts here, with the app, so it is in place before anything asks Firestore or a function.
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
}
