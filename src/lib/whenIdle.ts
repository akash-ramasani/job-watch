/**
 * Runs `task` once the page has loaded and the browser has nothing more urgent to do, at the latest `timeout` ms
 * after the load. For what the page does not need in order to be seen and used: analytics, error tracking.
 * Browser only.
 */
export function whenIdle(task: () => void, timeout = 4000): void {
  const run = () => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => task(), { timeout });
    else window.setTimeout(task, 1); // Safari has no requestIdleCallback
  };
  if (document.readyState === "complete") run();
  else window.addEventListener("load", run, { once: true });
}
