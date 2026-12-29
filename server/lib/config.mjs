// The containers' settings. On the server they come from /opt/jobwatch/app.env, which every deploy writes
// from the parameter /jobwatch/prod/config/env (infra/lib/box-stack.ts). Nothing secret is in the environment.

const need = (env, k) => {
  const v = env[k];
  if (!v) throw new Error(`setting ${k} is missing`);
  return v;
};

/** @param {Record<string, string | undefined>} env */
export function readConfig(env = process.env) {
  return {
    region: env.AWS_REGION || "us-west-2",
    stage: env.STAGE || "prod",
    publicUrl: env.PUBLIC_URL || "",
    siteOrigins: String(env.SITE_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    db: {
      host: need(env, "DB_HOST"),
      port: Number(env.DB_PORT || 5432),
      name: need(env, "DB_NAME"),
      appSecret: need(env, "DB_APP_SECRET"),
      adminSecret: env.DB_ADMIN_SECRET || "",
      caFile: env.DB_CA_FILE || "/etc/ssl/certs/rds-global-bundle.pem",
      ssl: env.DB_SSL !== "off", // "off" only for a PostgreSQL container on the laptop
    },
    filesBucket: need(env, "FILES_BUCKET"),
    backupsBucket: need(env, "BACKUPS_BUCKET"),
    paramPrefix: env.PARAM_PREFIX || "/jobwatch/prod/",
    cognito: { poolId: env.COGNITO_POOL_ID || "", webClientId: env.COGNITO_WEB_CLIENT_ID || "" },
    gitSha: env.GIT_SHA || "dev",
    color: env.COLOR || "",
    port: Number(env.PORT || 8080),
    tectonicDir: env.TECTONIC_DIR || "/opt/tectonic",
    // The functions (functions/index.js) served by this server. Schedules, document triggers and web push stay
    // off until the switch: Firebase is still doing that work, and it must not be done twice.
    functionsDir: env.FUNCTIONS_DIR || "/app/functions",
    schedules: env.SCHEDULES === "on",
    triggers: env.TRIGGERS === "on",
    push: env.PUSH === "on",
    // Limits that were numbers in the code (2026-12-29); each can be raised from the server's settings.
    liveMaxSockets: Number(env.LIVE_MAX_SOCKETS || 1500), // open pages (WebSockets) one api process holds
    apiPool: Number(env.API_DB_POOL || 30),               // database connections of one api process
    workerPool: Number(env.WORKER_DB_POOL || 20),         // and of the worker
    workerTasks: Number(env.WORKER_TASKS || 4),           // trigger tasks in hand at once
  };
}

/** One JSON line per event, so CloudWatch can filter on fields. */
export function log(event, fields = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));
}
