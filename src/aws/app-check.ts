/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// "firebase/app-check" for the AWS build: nothing to do. The API takes the person's token and holds every request
// to the access rules; App Check was Firebase's guard for its own endpoints.
export class ReCaptchaEnterpriseProvider { constructor(readonly siteKey?: string) {} }
export function initializeAppCheck(_app?: unknown, _options?: unknown): { app: unknown } { return { app: _app }; }
