// Runs in the browser before React hydrates (Next.js instrumentation-client
// convention), so error tracking can capture errors thrown during the first
// render. No-op if the Sentry DSN is not configured.
import { initErrorTracking } from "./lib/errorTracking";

initErrorTracking();
