import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secrets from "aws-cdk-lib/aws-secretsmanager";
import * as ssm from "aws-cdk-lib/aws-ssm";
import { Construct } from "constructs";
import { cfg, logGroup, paramPrefix } from "./config.ts";

interface Props extends cdk.StackProps {
  vpc: ec2.Vpc; boxSg: ec2.SecurityGroup;
  db: rds.DatabaseInstance; dbAdminSecret: secrets.ISecret; dbAppSecret: secrets.ISecret;
  files: s3.Bucket; backups: s3.Bucket; repo: ecr.Repository;
  pool: cognito.UserPool; webClient: cognito.UserPoolClient;
}

/** The one server: a fixed size, a fixed address, Docker, and the command that swaps in a new image. */
export class BoxStack extends cdk.Stack {
  readonly instance: ec2.Instance;
  readonly address: string;
  readonly deployDocument: string;

  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props);
    const registry = `${cfg.account}.dkr.ecr.${cfg.region}.amazonaws.com`;

    // ── Logs (the containers write here through Docker's awslogs driver) ──────
    for (const part of ["api", "worker", "caddy"]) {
      new logs.LogGroup(this, `Logs${part}`, { logGroupName: logGroup(part), retention: cfg.logDays, removalPolicy: cdk.RemovalPolicy.DESTROY });
    }

    // ── What the server may do ───────────────────────────────────────────────
    const role = new iam.Role(this, "Role", {
      roleName: `${cfg.name}-box`,
      assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName("AmazonSSMManagedInstanceCore"), // shell and deploys without SSH
        iam.ManagedPolicy.fromAwsManagedPolicyName("CloudWatchAgentServerPolicy"), // logs and metrics
      ],
    });
    props.repo.grantPull(role);
    props.files.grantReadWrite(role);
    props.backups.grantReadWrite(role);
    props.dbAdminSecret.grantRead(role);
    props.dbAppSecret.grantRead(role);
    // Accounts: making one at sign-up, removing one, signing a person out everywhere. Sign-in itself is between
    // the browser and Cognito.
    props.pool.grant(role, "cognito-idp:AdminCreateUser", "cognito-idp:AdminSetUserPassword", "cognito-idp:AdminDeleteUser",
      "cognito-idp:AdminUserGlobalSignOut", "cognito-idp:AdminGetUser", "cognito-idp:AdminUpdateUserAttributes", "cognito-idp:ListUsers");
    role.addToPolicy(new iam.PolicyStatement({
      actions: ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"],
      resources: [`arn:aws:ssm:${cfg.region}:${cfg.account}:parameter${paramPrefix}*`],
    }));

    // ── Plain settings the containers read at start (no secrets) ──────────────
    new ssm.StringParameter(this, "Env", {
      parameterName: `${paramPrefix}config/env`,
      description: "JobWatch: the containers' environment file (written to /opt/jobwatch/app.env on every deploy)",
      stringValue: [
        `AWS_REGION=${cfg.region}`,
        `STAGE=${cfg.stage}`,
        `PUBLIC_URL=https://${cfg.apiDomain}`,
        `SITE_ORIGINS=${cfg.siteOrigins.join(",")}`,
        `DB_HOST=${props.db.dbInstanceEndpointAddress}`,
        `DB_PORT=${props.db.dbInstanceEndpointPort}`,
        `DB_NAME=${cfg.name}`,
        `DB_APP_SECRET=${props.dbAppSecret.secretName}`,
        `DB_ADMIN_SECRET=${props.dbAdminSecret.secretName}`,
        `FILES_BUCKET=${props.files.bucketName}`,
        `BACKUPS_BUCKET=${props.backups.bucketName}`,
        `PARAM_PREFIX=${paramPrefix}`,
        `COGNITO_POOL_ID=${props.pool.userPoolId}`,
        `COGNITO_WEB_CLIENT_ID=${props.webClient.userPoolClientId}`,
        `SCHEDULES=${cfg.live ? "on" : "off"}`,
        `TRIGGERS=${cfg.live ? "on" : "off"}`,
        `PUSH=${cfg.live ? "on" : "off"}`,
        // The HTTP functions answer these origins only (functions/index.js CORS_ORIGINS reads this).
        `ALLOWED_ORIGINS=${[...cfg.siteOrigins, "https://greenhouse-jobs-scrapper.web.app", "https://greenhouse-jobs-scrapper.firebaseapp.com", "https://greenhouse-jobs-scrapper.vercel.app", ...cfg.previewOrigins].join(",")}`,
        "",
      ].join("\n"),
    });

    // ── First boot: Docker, Compose, the metrics agent, and the deploy entry point ──
    // Everything else on the server (compose.yml, Caddyfile, deploy.sh) comes out of the image on each deploy,
    // so it is versioned with the code and this script never needs to change.
    const userData = ec2.UserData.forLinux();
    userData.addCommands(
      "set -euxo pipefail",
      "dnf install -y docker amazon-cloudwatch-agent",
      "systemctl enable --now docker",
      "mkdir -p /usr/libexec/docker/cli-plugins /opt/jobwatch",
      "curl -fsSL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-aarch64 -o /usr/libexec/docker/cli-plugins/docker-compose",
      "chmod +x /usr/libexec/docker/cli-plugins/docker-compose",
      // 1 GB of swap: a safety margin on the small build size, unused on the final one
      "fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab",
      "cat > /opt/aws/amazon-cloudwatch-agent/etc/jobwatch.json <<'JSON'",
      JSON.stringify({
        agent: { metrics_collection_interval: 60 },
        metrics: {
          namespace: "CWAgent",
          append_dimensions: { InstanceId: "${aws:InstanceId}" },
          aggregation_dimensions: [["InstanceId"]],
          metrics_collected: {
            mem: { measurement: ["mem_used_percent"] },
            disk: { measurement: ["used_percent"], resources: ["/"], drop_device: true },
          },
        },
      }),
      "JSON",
      "/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:/opt/aws/amazon-cloudwatch-agent/etc/jobwatch.json",
      "cat > /opt/jobwatch/run-deploy.sh <<'SH'",
      "#!/bin/bash",
      "# Swap in an image that is already in the registry. Called by the SSM document jobwatch-deploy.",
      "set -euo pipefail",
      'TAG="${1:-}"',
      '[[ "$TAG" =~ ^[a-f0-9]{7,40}$ ]] || { echo "usage: run-deploy.sh <git sha>"; exit 2; }',
      "exec 9>/opt/jobwatch/deploy.lock",
      'flock -w 600 9 || { echo "another deploy is still running"; exit 3; }',
      `REGISTRY=${registry}`,
      `IMAGE=$REGISTRY/${cfg.name}:$TAG`,
      `aws ecr get-login-password --region ${cfg.region} | docker login --username AWS --password-stdin $REGISTRY >/dev/null 2>&1`,
      'docker pull -q "$IMAGE"',
      'id=$(docker create "$IMAGE")',
      "rm -rf /opt/jobwatch/box.new",
      'docker cp "$id":/app/box /opt/jobwatch/box.new',
      'docker rm "$id" >/dev/null',
      "rm -rf /opt/jobwatch/box && mv /opt/jobwatch/box.new /opt/jobwatch/box",
      'exec bash /opt/jobwatch/box/deploy.sh "$IMAGE"',
      "SH",
      "chmod +x /opt/jobwatch/run-deploy.sh",
    );

    this.instance = new ec2.Instance(this, "Box", {
      instanceName: cfg.name,
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC, availabilityZones: [cfg.zoneA] },
      instanceType: new ec2.InstanceType(cfg.serverSize),
      // Pinned in cdk.context.json: a newer system image never replaces the server by surprise.
      machineImage: ec2.MachineImage.latestAmazonLinux2023({ cpuType: ec2.AmazonLinuxCpuType.ARM_64, cachedInContext: true }),
      securityGroup: props.boxSg,
      role,
      httpTokens: ec2.HttpTokens.REQUIRED, // instance metadata v2 only
      httpPutResponseHopLimit: 2, // so the containers can use the server's role
      blockDevices: [{ deviceName: "/dev/xvda", volume: ec2.BlockDeviceVolume.ebs(cfg.serverDiskGb, { volumeType: ec2.EbsDeviceVolumeType.GP3, encrypted: true }) }],
      userData,
      associatePublicIpAddress: true,
      disableApiTermination: true,
    });

    const eip = new ec2.CfnEIP(this, "Address", { domain: "vpc", tags: [{ key: "Name", value: cfg.name }] });
    new ec2.CfnEIPAssociation(this, "AddressOnBox", { allocationId: eip.attrAllocationId, instanceId: this.instance.instanceId });
    this.address = eip.attrPublicIp;

    // ── The one command CI may run on the server ─────────────────────────────
    this.deployDocument = `${cfg.name}-deploy`;
    new ssm.CfnDocument(this, "Deploy", {
      name: this.deployDocument,
      documentType: "Command",
      updateMethod: "NewVersion",
      content: {
        schemaVersion: "2.2",
        description: "Swap in a JobWatch image that is already in the registry",
        parameters: { tag: { type: "String", description: "the commit the image was built from", allowedPattern: "^[a-f0-9]{7,40}$" } },
        mainSteps: [{ action: "aws:runShellScript", name: "deploy", inputs: { timeoutSeconds: "900", runCommand: ["/opt/jobwatch/run-deploy.sh {{ tag }}"] } }],
      },
    });

    // ── Security updates, Sundays 03:00 Pacific, with a reboot when one is needed ──
    new ssm.CfnAssociation(this, "Patching", {
      associationName: `${cfg.name}-patching`,
      name: "AWS-RunPatchBaseline",
      scheduleExpression: "cron(0 11 ? * SUN *)",
      applyOnlyAtCronInterval: true,
      targets: [{ key: "InstanceIds", values: [this.instance.instanceId] }],
      parameters: { Operation: ["Install"], RebootOption: ["RebootIfNeeded"] },
    });

    new cdk.CfnOutput(this, "ServerAddress", { value: this.address, description: `the A record for ${cfg.apiDomain}` });
    new cdk.CfnOutput(this, "ServerId", { value: this.instance.instanceId });
  }
}
