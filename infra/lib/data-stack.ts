import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secrets from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import { cfg } from "./config.ts";

interface Props extends cdk.StackProps { vpc: ec2.Vpc; dbSg: ec2.SecurityGroup }

/** What must never be lost: the database, the files, the images. Everything here is kept if the stack is deleted. */
export class DataStack extends cdk.Stack {
  readonly db: rds.DatabaseInstance;
  readonly dbAdminSecret: secrets.ISecret;
  readonly dbAppSecret: secrets.Secret;
  readonly files: s3.Bucket;
  readonly backups: s3.Bucket;
  readonly repo: ecr.Repository;

  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props);
    const keep = cdk.RemovalPolicy.RETAIN;

    // ── Database ────────────────────────────────────────────────────────────
    const engine = rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.of("18", "18") });
    const pgLogs = new logs.LogGroup(this, "DbLogs", {
      logGroupName: `/aws/rds/instance/${cfg.name}/postgresql`, retention: cfg.logDays, removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    this.db = new rds.DatabaseInstance(this, "Db", {
      instanceIdentifier: cfg.name,
      engine,
      instanceType: new ec2.InstanceType(cfg.dbSize),
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [props.dbSg],
      availabilityZone: cfg.zoneA,
      multiAz: false,
      publiclyAccessible: false,
      databaseName: cfg.name,
      // The admin is used by migrations only. The application signs in as jobwatch_app (dbAppSecret).
      credentials: rds.Credentials.fromGeneratedSecret("jobwatch_admin", { secretName: `${cfg.name}/${cfg.stage}/db-admin` }),
      allocatedStorage: cfg.dbStorageGb, // no maxAllocatedStorage: storage does not grow by itself
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      backupRetention: cdk.Duration.days(14),
      preferredBackupWindow: "09:00-10:00", // 01:00 Pacific
      preferredMaintenanceWindow: "sun:11:00-sun:12:00", // Sunday 03:00 Pacific
      autoMinorVersionUpgrade: true,
      copyTagsToSnapshot: true,
      deletionProtection: true,
      removalPolicy: keep,
      cloudwatchLogsExports: ["postgresql"],
      parameterGroup: new rds.ParameterGroup(this, "DbParams", {
        engine,
        description: "JobWatch: TLS required, statement statistics, slow queries logged",
        parameters: {
          "rds.force_ssl": "1",
          shared_preload_libraries: "pg_stat_statements",
          log_min_duration_statement: "500",
        },
      }),
    });
    this.db.node.addDependency(pgLogs);
    this.dbAdminSecret = this.db.secret!;

    this.dbAppSecret = new secrets.Secret(this, "DbApp", {
      secretName: `${cfg.name}/${cfg.stage}/db-app`,
      description: "The application's own database role (created by server/migrate.mjs)",
      generateSecretString: { secretStringTemplate: JSON.stringify({ username: "jobwatch_app" }), generateStringKey: "password", excludePunctuation: true, passwordLength: 40 },
      removalPolicy: keep,
    });

    // ── Files ───────────────────────────────────────────────────────────────
    const bucket = (id: string, name: string, extra: Partial<s3.BucketProps>) => new s3.Bucket(this, id, {
      bucketName: `${cfg.name}-${name}-${cfg.account}-usw2`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: keep,
      ...extra,
    });
    this.files = bucket("Files", "files", {
      versioned: true, // an overwritten application record can be brought back
      cors: [{
        allowedOrigins: [...cfg.siteOrigins], allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT, s3.HttpMethods.HEAD],
        allowedHeaders: ["*"], exposedHeaders: ["ETag"], maxAge: 3600,
      }],
      lifecycleRules: [
        { id: "traces-30-days", prefix: "traces/", expiration: cdk.Duration.days(30) },
        { id: "old-versions-30-days", noncurrentVersionExpiration: cdk.Duration.days(30), abortIncompleteMultipartUploadAfter: cdk.Duration.days(7) },
      ],
    });
    this.backups = bucket("Backups", "backups", {
      lifecycleRules: [{ id: "dumps-8-weeks", prefix: "dumps/", expiration: cdk.Duration.days(56), abortIncompleteMultipartUploadAfter: cdk.Duration.days(7) }],
    });

    // ── Images ──────────────────────────────────────────────────────────────
    this.repo = new ecr.Repository(this, "Repo", {
      repositoryName: cfg.name, imageScanOnPush: true, removalPolicy: keep,
      lifecycleRules: [{ description: "keep the newest 15 images", maxImageCount: 15 }],
    });

    new cdk.CfnOutput(this, "DbEndpoint", { value: this.db.dbInstanceEndpointAddress });
    new cdk.CfnOutput(this, "FilesBucket", { value: this.files.bucketName });
    new cdk.CfnOutput(this, "BackupsBucket", { value: this.backups.bucketName });
    new cdk.CfnOutput(this, "ImageRepo", { value: this.repo.repositoryUri });
  }
}
