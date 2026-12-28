/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// "firebase/messaging" for the AWS build: the site's own browser notifications ("Job sync complete") went through
// Firebase Cloud Messaging and are off here; the Settings switch finds no push support and says so.
export interface Messaging { readonly app: unknown }
export async function isSupported(): Promise<boolean> { return false; }
export function getMessaging(app?: unknown): Messaging { return { app }; }
export async function getToken(_m: Messaging, _options?: unknown): Promise<string> { return ""; }
export function onMessage(_m: Messaging, _next: unknown): () => void { return () => {}; }
