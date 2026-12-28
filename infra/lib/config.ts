// One place for every name and size (docs/aws-setup-plan.md). Nothing here scales by itself:
// a size changes when this file changes and `cdk deploy` runs.
export const cfg = {
  account: "413790913288",
  region: "us-west-2",
  zoneA: "us-west-2a", // the server and the database live here
  zoneB: "us-west-2b", // RDS needs a subnet group over two zones
  name: "jobwatch",
  stage: "prod",
  apiDomain: "api.jobwatch.akashramasani.com",
  siteOrigins: ["https://jobwatch.akashramasani.com"],
  repo: "akash-ramasani/job-watch",

  // The sizes past which more money buys no more speed (docs/aws-migration-plan.md, section 12). Raised from
  // "t4g.small" and "t4g.micro" for the switch on 2026-12-27.
  serverSize: "c7g.xlarge",
  dbSize: "t4g.medium",

  serverDiskGb: 30,
  dbStorageGb: 20,
  // true since the switch on 2026-12-28: AWS reads the boards, runs the triggers and sends the pushes. false
  // makes it stand by again (the way back, docs/aws-switch.md), for when Firebase is doing that work.
  live: true,
  // Where the site may be served from besides its own address: the AWS-mode preview on Vercel.
  previewOrigins: ["https://jobwatch-on-aws.vercel.app"],
  budgetUsd: 220, // a tripwire, not a limit
  logDays: 14,
} as const;

export const paramPrefix = `/${cfg.name}/${cfg.stage}/`;
export const logGroup = (part: string) => `/${cfg.name}/${cfg.stage}/${part}`;
