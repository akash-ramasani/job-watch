// JobWatch on AWS (docs/aws-setup-plan.md). Deployed from the laptop:
//   cd infra && npx cdk diff --all --profile nimesh && npx cdk deploy --all --profile nimesh
import * as cdk from "aws-cdk-lib";
import { cfg } from "../lib/config.ts";
import { NetworkStack } from "../lib/network-stack.ts";
import { DataStack } from "../lib/data-stack.ts";
import { AuthStack } from "../lib/auth-stack.ts";
import { BoxStack } from "../lib/box-stack.ts";
import { OpsStack } from "../lib/ops-stack.ts";
import { CiStack } from "../lib/ci-stack.ts";

const app = new cdk.App();
const env = { account: cfg.account, region: cfg.region };
const name = (part: string) => `${cfg.name}-${part}`;

const network = new NetworkStack(app, name("network"), { env, description: "JobWatch: VPC, subnets, firewalls" });
const data = new DataStack(app, name("data"), {
  env, description: "JobWatch: database, buckets, image registry", terminationProtection: true,
  vpc: network.vpc, dbSg: network.dbSg,
});
const auth = new AuthStack(app, name("auth"), { env, description: "JobWatch: sign-in (Cognito)", terminationProtection: true });
const box = new BoxStack(app, name("box"), {
  env, description: "JobWatch: the server",
  vpc: network.vpc, boxSg: network.boxSg,
  db: data.db, dbAdminSecret: data.dbAdminSecret, dbAppSecret: data.dbAppSecret,
  files: data.files, backups: data.backups, repo: data.repo,
  pool: auth.pool, webClient: auth.webClient,
});
new OpsStack(app, name("ops"), { env, description: "JobWatch: alarms, dashboard, budget, audit trail", instance: box.instance, db: data.db });
new CiStack(app, name("ci"), { env, description: "JobWatch: GitHub Actions deploy role", repo: data.repo, instance: box.instance, deployDocument: box.deployDocument });

cdk.Tags.of(app).add("project", cfg.name);
