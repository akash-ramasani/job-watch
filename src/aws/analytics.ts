/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// "firebase/analytics" for the AWS build: off. PostHog and Vercel Analytics (lib/analytics.ts) carry on unchanged.
export interface Analytics { readonly app: unknown }
export async function isSupported(): Promise<boolean> { return false; }
export function getAnalytics(app?: unknown): Analytics { return { app }; }
export function logEvent(_a: Analytics, _name: string, _params?: unknown): void {}
export function setUserId(_a: Analytics, _id: string | null): void {}
export function setUserProperties(_a: Analytics, _props: unknown): void {}
