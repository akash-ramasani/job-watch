/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// "firebase/functions" for the AWS build: a callable is a POST to the JobWatch API at /<name>, in the same
// { data } -> { result } protocol, with the person's token.
import { api, ApiError } from "./core";

export interface Functions { readonly region: string }
export interface HttpsCallableOptions { timeout?: number; headers?: Record<string, string> }
export interface HttpsCallableResult<T = unknown> { readonly data: T }
export type HttpsCallable<Req = unknown, Res = unknown> = (data?: Req | null) => Promise<HttpsCallableResult<Res>>;
export function getFunctions(_app?: unknown, region = "us-west-2"): Functions { return { region }; }
export function httpsCallable<Req = unknown, Res = unknown>(_functions: Functions, name: string, options?: HttpsCallableOptions): HttpsCallable<Req, Res> {
  return async (data) => {
    try {
      const r = await api<{ result: Res }>(`/${name}`, { data: data ?? null }, { headers: options?.headers });
      return { data: r.result };
    } catch (e) {
      const err = e as ApiError;
      throw new ApiError(`functions/${err.code || "internal"}`, err.message, err.status, err.details); // the codes the Firebase SDK gave
    }
  };
}
