import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../lib/config.mjs";
import { backoffMs, MAX_ATTEMPTS } from "../lib/tasks.mjs";
import { dumpIsDue, dumpKey } from "../dump.mjs";
import { migrationFiles } from "../migrate.mjs";

const ENV = { DB_HOST: "db.local", DB_NAME: "jobwatch", DB_APP_SECRET: "jobwatch/prod/db-app", FILES_BUCKET: "f", BACKUPS_BUCKET: "b" };

test("settings: the required ones are required, the rest have defaults", () => {
  const c = readConfig({ ...ENV, SITE_ORIGINS: "https://a.example, https://b.example" });
  assert.equal(c.db.port, 5432);
  assert.equal(c.db.ssl, true);
  assert.deepEqual(c.siteOrigins, ["https://a.example", "https://b.example"]);
  assert.equal(c.paramPrefix, "/jobwatch/prod/");
  assert.throws(() => readConfig({ ...ENV, DB_HOST: "" }), /DB_HOST is missing/);
});

test("a failed task waits longer each time, five minutes at most", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(backoffMs), [5000, 20000, 80000, 300000, 300000]);
  assert.equal(MAX_ATTEMPTS, 5);
});

test("the weekly dump is due when there is none, or the last is a week old", async () => {
  const db = (at) => ({ query: async () => ({ rows: at ? [{ value: { at } }] : [] }) });
  const now = Date.parse("2026-12-27T12:00:00Z"), day = 86400000;
  assert.equal(await dumpIsDue(db(0), now), true);
  assert.equal(await dumpIsDue(db(now - 6 * day), now), false);
  assert.equal(await dumpIsDue(db(now - 7 * day), now), true);
  assert.equal(dumpKey(new Date("2026-12-27T09:05:00Z")), "dumps/jobwatch-2026-12-27-09-05.dump");
});

test("migrations are numbered files, in order", () => {
  const files = migrationFiles();
  assert.ok(files.length >= 1);
  assert.equal(files[0], "001_setup.sql");
  assert.deepEqual(files, [...files].sort());
});
