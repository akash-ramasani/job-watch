// Database migrations, run by every deploy before the new containers start:  node server/migrate.mjs
//
// Signs in as the admin (used for nothing else), makes sure the application's role exists with the password in
// its secret, then applies db/migrations/*.sql in name order, each in one transaction (or, for an index built
// without stopping writes, one statement at a time: migrationPlan) and as the application's
// role, so every table belongs to jobwatch_app. A migration that has run is never run again (schema_migrations).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { log, readConfig } from "./lib/config.mjs";
import { connectionOptions, dbCredentials } from "./lib/db.mjs";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "db", "migrations");

export function migrationFiles(dir = DIR) {
  return fs.readdirSync(dir).filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();
}

/**
 * How a migration file is run. One whose first line is "-- outside a transaction" runs one statement at a time
 * with no transaction around it, which `create index concurrently` needs: that builds an index while the table
 * stays open for writing, and a plain `create index` inside the file's transaction holds every write to the
 * table until the file is done (2026-12-29: docs is the one table everything writes to). Every statement of such
 * a file must be safe to run again, because a failure part-way leaves the earlier ones done and the file not
 * recorded. Its comments are whole lines; a statement ends with ";" at the end of a line.
 */
export function migrationPlan(sql) {
  const alone = /^--\s*outside a transaction\s*(\n|$)/i.test(sql);
  if (!alone) return { alone, statements: [sql] };
  const body = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
  return { alone, statements: body.split(/;[ \t]*(?:\n|$)/).map((x) => x.trim()).filter(Boolean) };
}

export async function migrate(cfg) {
  const admin = await dbCredentials(cfg, "admin");
  const app = await dbCredentials(cfg, "app");
  if (!/^[a-z_][a-z0-9_]*$/.test(app.username)) throw new Error("the application role's name is not a plain identifier");
  const c = new pg.Client(connectionOptions(cfg, admin, { application_name: "jobwatch-migrate" }));
  await c.connect();
  const ran = [];
  try {
    await c.query("select pg_advisory_lock(hashtext('jobwatch-migrate'))"); // two deploys never migrate at once
    const role = pg.escapeIdentifier(app.username);
    const password = pg.escapeLiteral(app.password);
    const exists = await c.query("select 1 from pg_roles where rolname = $1", [app.username]);
    await c.query(`${exists.rowCount ? "alter" : "create"} role ${role} login password ${password}`);
    await c.query(`grant ${role} to current_user`);
    await c.query(`grant all on database ${pg.escapeIdentifier(cfg.db.name)} to ${role}`);
    await c.query(`alter schema public owner to ${role}`);
    // Extensions need the admin; what they provide is then used by the application's role.
    await c.query("create extension if not exists pg_stat_statements");
    await c.query("create extension if not exists pg_trgm");

    await c.query(`set role ${role}`);
    await c.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
    const have = new Set((await c.query("select name from schema_migrations")).rows.map((r) => r.name));
    for (const f of migrationFiles()) {
      if (have.has(f)) continue;
      const sql = fs.readFileSync(path.join(DIR, f), "utf8");
      const plan = migrationPlan(sql);
      if (plan.alone) {
        try {
          for (const statement of plan.statements) await c.query(statement);
          await c.query("insert into schema_migrations (name) values ($1)", [f]);
        } catch (e) {
          throw new Error(`${f}: ${e.message}`);
        }
        ran.push(f);
        continue;
      }
      await c.query("begin");
      try {
        await c.query(sql);
        await c.query("insert into schema_migrations (name) values ($1)", [f]);
        await c.query("commit");
      } catch (e) {
        await c.query("rollback");
        throw new Error(`${f}: ${e.message}`);
      }
      ran.push(f);
    }
    await c.query("reset role");
  } finally {
    await c.end().catch(() => {});
  }
  return ran;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const ran = await migrate(readConfig());
  log("migrate.done", { applied: ran });
}
