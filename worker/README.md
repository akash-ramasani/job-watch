# worker/

The runtime for the maintenance scripts in `scripts/` that open the database
(ai-scoring-pause, app-record, clear-rate-limit-errors, import-latex-resume,
location-audit, replay-history, rescore-jobs, retain-week, run-sync-now, seed-
workday-feeds, skip-report, stage-clock, usage-report): `lib/firestore.mjs`
opens Firestore and Storage as the admin with `service-account.json` (not
committed), and `package.json` holds `firebase-admin`.

    cd worker && npm install
    node ../scripts/run-sync-now.mjs

Applications are filled and submitted by the browser extension (`extension/`)
with the server functions in `functions/lib/apply/`; the old Playwright
applier that lived here was removed on 2026-11-13.
