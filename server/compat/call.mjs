// Call one of the functions on this server as a given person, for checks:  (inside an api container)
//   node server/compat/call.mjs <function> '<json data>' [--uid <uid>] [--get]
// It signs a five-minute token with the server's own key and asks the api over HTTP, so the whole path is used.
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { createRequire } from "node:module";
import { readConfig } from "../lib/config.mjs";

const require = createRequire(import.meta.url);
const runtime = require("./runtime.cjs");
const [name, json = "{}"] = process.argv.slice(2);
const flag = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : ""; };
const cfg = readConfig();
const key = (await new SSMClient({ region: cfg.region }).send(new GetParameterCommand({ Name: `${cfg.paramPrefix}EXT_TOKEN_KEY`, WithDecryption: true }))).Parameter.Value;
runtime.state.tokenKey = key;
const uid = flag("--uid");
const headers = { "content-type": "application/json", ...(uid ? { authorization: `Bearer ${runtime.mintToken(uid, { ttlSeconds: 300, claims: { source: "check" } })}` } : {}) };
const get = process.argv.includes("--get");
const t0 = performance.now();
const res = await fetch(`http://127.0.0.1:${cfg.port}/${name}`, get ? { headers } : { method: "POST", headers, body: JSON.stringify(process.argv.includes("--raw") ? JSON.parse(json) : { data: JSON.parse(json) }) });
const text = await res.text();
const max = Number(flag("--max") || 1500);
console.log(JSON.stringify({ fn: name, status: res.status, ms: Math.round(performance.now() - t0), bytes: text.length }));
console.log(text.length > max ? `${text.slice(0, max)}… (${text.length} characters)` : text);
