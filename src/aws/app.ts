/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// "firebase/app" for the AWS build: there is no app object to start; the parts hold their own state.
export interface FirebaseApp { readonly name: string; readonly options: Record<string, unknown> }
export function initializeApp(options: Record<string, unknown> = {}): FirebaseApp { return { name: "[DEFAULT]", options }; }
export function getApps(): FirebaseApp[] { return []; }
