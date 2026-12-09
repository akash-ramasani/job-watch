// Shared by the root layout (a server component) and the client auth code, so
// this file must stay free of "use client".

/**
 * localStorage flag: "1" while this browser last saw a signed-in session.
 * Only a hint, so `/` can show a spinner instead of the landing page while
 * Firebase restores the session. Never used for access decisions.
 */
export const SIGNED_IN_HINT_KEY = "jw_signed_in";

/** Paths whose server HTML is the signed-out page (landing, login, signup, forgot password). */
const VISITOR_PATHS = ["/", "/login", "/signup", "/forgot-password"];

/** Id of the <style> element that RESTORING_SCRIPT adds. */
const RESTORING_STYLE_ID = "jw-restoring";

/** Removes the cover that RESTORING_SCRIPT put over the page, if any. Browser only. */
export function liftRestoringCover(): void {
  document.getElementById(RESTORING_STYLE_ID)?.remove();
}

/**
 * Inline script for the root layout, run before the page is painted. On a
 * visitor page, in a browser that was signed in last time, it hides the
 * server-rendered visitor page so it does not flash before the dashboard (the
 * old app showed nothing until JavaScript ran). `useSignedInHint` removes the
 * cover once the loading screen is up, AppShell once the session is known, and
 * the timeout if JavaScript never gets that far.
 */
export const RESTORING_SCRIPT =
  `(function(){try{if(${JSON.stringify(VISITOR_PATHS)}.indexOf(location.pathname.replace(/\\/+$/,"")||"/")>-1&&` +
  `localStorage.getItem(${JSON.stringify(SIGNED_IN_HINT_KEY)})==="1"){` +
  `var s=document.createElement("style");s.id=${JSON.stringify(RESTORING_STYLE_ID)};` +
  `s.textContent="#root{visibility:hidden}#jw-restoring-skeleton{display:block}";document.head.appendChild(s);` +
  `setTimeout(function(){s.remove()},5000)}}catch(e){}})()`;
