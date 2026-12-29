// admin-api.mjs — read JobWatch's data through its own API, for a script run on the owner's Mac when the database
// tunnel (scripts/aws/tunnel.sh) is not there. Read-only here: get one document, or every document of a collection.
// The token is one only the server's key can sign; the key is read from AWS with the owner's CLI profile
// (AWS_PROFILE, "nimesh" by default) and never written anywhere.
import { createRequire } from "node:module";

const require = createRequire(new URL("../../server/package.json", import.meta.url));
const API = process.env.JOBWATCH_API || "https://api.jobwatch.akashramasani.com";
export const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";

let _token = { value: "", at: 0 };
async function token() {
  if (_token.value && Date.now() - _token.at < 4 * 60 * 1000) return _token.value;
  process.env.AWS_PROFILE ||= "nimesh";
  const runtime = require("./compat/runtime.cjs");
  const { SSMClient, GetParameterCommand } = require("@aws-sdk/client-ssm");
  const key = await new SSMClient({ region: process.env.AWS_REGION || "us-west-2" }).send(new GetParameterCommand({ Name: "/jobwatch/prod/EXT_TOKEN_KEY", WithDecryption: true }));
  runtime.state.tokenKey = key.Parameter.Value;
  _token = { value: runtime.mintToken("scripts", { ttlSeconds: 300, claims: { admin: true } }), at: Date.now() };
  return _token.value;
}
async function post(path, body) {
  const res = await fetch(`${API}${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${await token()}` }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
}
/** Times come as { $ts: microseconds }: as ISO text, which is what the scripts compare and print. */
const plain = (v) => (v && typeof v === "object"
  ? (typeof v.$ts === "number" ? new Date(v.$ts / 1000).toISOString() : Array.isArray(v) ? v.map(plain) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])))
  : v);

/** One document's fields, or null when it is not there. */
export async function getDoc(path) {
  const d = (await post("/db/get", { paths: [path] })).docs?.[0];
  return d && d.exists !== false ? plain(d.data) : null;
}
/** Every document of a collection: [{ id, ...fields }]. */
export async function listDocs(parent, limit = 20000) {
  return ((await post("/db/query", { query: { parent, limit } })).docs || []).map((d) => ({ id: d.path.split("/").pop(), ...plain(d.data) }));
}
