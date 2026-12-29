// PostgreSQL: one small pool per process, opened at start and kept. Passwords come from Secrets Manager
// through the server's role; TLS is checked against Amazon's RDS certificates.
import fs from "node:fs";
import pg from "pg";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

/** { username, password } of a database role. `env` names a variable with the JSON instead (laptop only). */
export async function dbCredentials(cfg, role = "app") {
  const local = process.env[role === "admin" ? "DB_ADMIN_CREDENTIALS" : "DB_APP_CREDENTIALS"];
  if (local) return JSON.parse(local);
  const name = role === "admin" ? cfg.db.adminSecret : cfg.db.appSecret;
  if (!name) throw new Error(`no secret is configured for the ${role} database role`);
  const sm = new SecretsManagerClient({ region: cfg.region });
  const out = await sm.send(new GetSecretValueCommand({ SecretId: name }));
  return JSON.parse(out.SecretString || "{}");
}

export function connectionOptions(cfg, cred, extra = {}) {
  return {
    host: cfg.db.host, port: cfg.db.port, database: cfg.db.name,
    user: cred.username, password: cred.password,
    ssl: cfg.db.ssl ? { ca: fs.readFileSync(cfg.db.caFile, "utf8"), rejectUnauthorized: true } : false,
    keepAlive: true,
    ...extra,
  };
}

/** @returns {Promise<pg.Pool>} */
// statementMs / idleInTxMs: a statement or an open transaction that runs past this is ended by the database
// (2026-12-29: with no limit, one runaway scan or one hung transaction kept its connection and its locks for
// good, and ten of them were the whole pool).
export async function makePool(cfg, { role = "app", max = 10, name = "jobwatch", statementMs = 0, idleInTxMs = 0 } = {}) {
  const cred = await dbCredentials(cfg, role);
  const limits = { ...(statementMs > 0 ? { statement_timeout: statementMs | 0 } : {}), ...(idleInTxMs > 0 ? { idle_in_transaction_session_timeout: idleInTxMs | 0 } : {}) };
  const pool = new pg.Pool(connectionOptions(cfg, cred, { max, application_name: name, idleTimeoutMillis: 0, connectionTimeoutMillis: 10000, ...limits }));
  pool.on("error", (err) => console.error(JSON.stringify({ at: new Date().toISOString(), event: "db.pool.error", error: err.message })));
  return pool;
}

/**
 * A connection of its own that listens on channels and comes back by itself when it drops.
 * `onMessage(channel, payload)`; `onUp()` runs after every (re)connection, so the caller can catch up on
 * whatever was notified while the line was down.
 */
export async function listen(cfg, channels, onMessage, { role = "app", name = "jobwatch-listen", onUp = () => {} } = {}) {
  const cred = await dbCredentials(cfg, role);
  let client = null, closed = false, timer = null;
  const connect = async () => {
    if (closed) return;
    const c = new pg.Client(connectionOptions(cfg, cred, { application_name: name }));
    const again = () => { if (client === c) client = null; if (!closed && !timer) timer = setTimeout(() => { timer = null; connect().catch(() => {}); }, 1000); };
    c.on("error", again);
    c.on("end", again);
    c.on("notification", (m) => { try { onMessage(m.channel, m.payload || ""); } catch (e) { console.error(e); } });
    try {
      await c.connect();
      for (const ch of channels) await c.query(`listen ${pg.escapeIdentifier(ch)}`);
      client = c;
      onUp();
    } catch (e) {
      c.end().catch(() => {});
      again();
    }
  };
  await connect();
  return { close: async () => { closed = true; clearTimeout(timer); await client?.end().catch(() => {}); } };
}
