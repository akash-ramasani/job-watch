/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// "firebase/storage" for the AWS build: files go to the JobWatch API (PUT /files/<path>), which keeps them in S3
// under the rules of storage.rules; a file's address works in an <img> or a link without a sign-in header.
import { api } from "./core";

export interface FirebaseStorage { readonly type: "storage" }
export interface StorageReference { readonly fullPath: string; readonly name: string }
export interface UploadMetadata { contentType?: string; cacheControl?: string; customMetadata?: Record<string, string> }
export function getStorage(_app?: unknown): FirebaseStorage { return { type: "storage" }; }
export function ref(_storage: FirebaseStorage, path: string): StorageReference {
  const fullPath = path.split("/").filter(Boolean).join("/");
  return { fullPath, name: fullPath.slice(fullPath.lastIndexOf("/") + 1) };
}
const pathOf = (r: StorageReference) => `/files/${r.fullPath.split("/").map(encodeURIComponent).join("/")}`;
const urls = new Map<string, string>();
export async function uploadBytes(r: StorageReference, data: Blob | Uint8Array | ArrayBuffer, metadata?: UploadMetadata): Promise<{ ref: StorageReference; metadata: UploadMetadata }> {
  const out = await api<{ url: string }>(pathOf(r), null, { method: "PUT", raw: data as BodyInit, headers: { "content-type": metadata?.contentType || (data instanceof Blob && data.type) || "application/octet-stream" } });
  urls.set(r.fullPath, out.url);
  return { ref: r, metadata: metadata || {} };
}
export async function getDownloadURL(r: StorageReference): Promise<string> {
  const known = urls.get(r.fullPath);
  if (known) return known;
  return (await api<{ url: string }>("/files/url", { path: r.fullPath })).url;
}
