import * as cdk from "aws-cdk-lib";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as cloudtrail from "aws-cdk-lib/aws-cloudtrail";
import * as cw from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";
import { cfg } from "./config.ts";

interface Props extends cdk.StackProps { instance: ec2.Instance; db: rds.DatabaseInstance }

/** Alarms, the dashboard, the budget tripwire and the record of who changed what. */
export class OpsStack extends cdk.Stack {
  readonly alarmTopic: sns.Topic;

  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props);
    const GB = 1024 ** 3;
    const min = (n: number) => cdk.Duration.minutes(n);

    // Every alarm goes here. Subscribe an address once:
    //   aws sns subscribe --topic-arn <AlarmTopic> --protocol email --notification-endpoint <address>
    this.alarmTopic = new sns.Topic(this, "Alarms", { topicName: `${cfg.name}-alarms`, displayName: "JobWatch alarms" });
    this.alarmTopic.addToResourcePolicy(new iam.PolicyStatement({
      sid: "BudgetsMayPublish", actions: ["sns:Publish"], resources: [this.alarmTopic.topicArn],
      principals: [new iam.ServicePrincipal("budgets.amazonaws.com")],
    }));
    const notify = new cwActions.SnsAction(this.alarmTopic);

    const box = { InstanceId: props.instance.instanceId };
    const dbDim = { DBInstanceIdentifier: props.db.instanceIdentifier };
    const m = (namespace: string, metricName: string, dimensionsMap: Record<string, string> | undefined, statistic: string, period = min(1)) =>
      new cw.Metric({ namespace, metricName, dimensionsMap, statistic, period });

    const serverCpu = m("AWS/EC2", "CPUUtilization", box, "Average", min(5));
    const serverMem = m("CWAgent", "mem_used_percent", box, "Average", min(5));
    const serverDisk = m("CWAgent", "disk_used_percent", box, "Average", min(5));
    const serverStatus = m("AWS/EC2", "StatusCheckFailed", box, "Maximum");
    const dbCpu = m("AWS/RDS", "CPUUtilization", dbDim, "Average", min(5));
    const dbFree = m("AWS/RDS", "FreeStorageSpace", dbDim, "Minimum", min(5));
    const dbSurplus = m("AWS/RDS", "CPUSurplusCreditsCharged", dbDim, "Maximum", min(5));
    const dbConnections = m("AWS/RDS", "DatabaseConnections", dbDim, "Maximum", min(5));
    const apiBeat = m("JobWatch", "ApiHeartbeat", undefined, "Sum");
    const workerBeat = m("JobWatch", "WorkerHeartbeat", undefined, "Sum");
    const taskAge = m("JobWatch", "OldestTaskSeconds", undefined, "Maximum");
    // A stopped process sends nothing, and CloudWatch is slow to call nothing a breach (it first looks back for
    // older points: stopping the worker on 2026-12-27 raised no alarm in 5 minutes). Counting a silent minute
    // as 0 makes it an ordinary "below 1 for 2 minutes" alarm.
    const silentIsZero = (metric: cw.Metric, label: string) => new cw.MathExpression({ expression: "FILL(m, 0)", usingMetrics: { m: metric }, period: min(1), label });

    const alarm = (id: string, description: string, metric: cw.IMetric, o: { threshold: number; periods: number; op?: cw.ComparisonOperator; missing?: cw.TreatMissingData }) => {
      const a = new cw.Alarm(this, id, {
        alarmName: `${cfg.name}-${id}`, alarmDescription: description, metric,
        threshold: o.threshold, evaluationPeriods: o.periods, datapointsToAlarm: o.periods,
        comparisonOperator: o.op ?? cw.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: o.missing ?? cw.TreatMissingData.NOT_BREACHING,
      });
      a.addAlarmAction(notify);
      a.addOkAction(notify);
      return a;
    };
    const LOW = cw.ComparisonOperator.LESS_THAN_THRESHOLD;
    const GONE = cw.TreatMissingData.BREACHING;

    alarm("server-status", "The server failed an EC2 status check", serverStatus, { threshold: 0, periods: 2, missing: GONE });
    alarm("server-cpu", "Server CPU above 80% for 10 minutes", serverCpu, { threshold: 80, periods: 2 });
    alarm("server-memory", "Server memory above 85%", serverMem, { threshold: 85, periods: 2 });
    alarm("server-disk", "Server disk above 80%", serverDisk, { threshold: 80, periods: 1 });
    alarm("api-heartbeat", "The api container has not reported for 2 minutes", silentIsZero(apiBeat, "api heartbeats"), { threshold: 1, periods: 2, op: LOW, missing: GONE });
    alarm("worker-heartbeat", "The worker container has not reported for 2 minutes", silentIsZero(workerBeat, "worker heartbeats"), { threshold: 1, periods: 2, op: LOW, missing: GONE });
    alarm("task-waiting", "A task has waited over 30 seconds for the worker", taskAge, { threshold: 30, periods: 2 });
    alarm("db-cpu", "Database CPU above 80% for 10 minutes", dbCpu, { threshold: 80, periods: 2 });
    alarm("db-storage", "Database storage over 70% full", dbFree, { threshold: cfg.dbStorageGb * GB * 0.3, periods: 1, op: LOW });
    alarm("db-cpu-credits", "The database is being charged for surplus CPU credits", dbSurplus, { threshold: 0, periods: 1 });

    const graph = (title: string, left: cw.IMetric[], width = 8) => new cw.GraphWidget({ title, left, width, height: 6 });
    new cw.Dashboard(this, "Dashboard", {
      dashboardName: cfg.name,
      widgets: [
        [graph("Server CPU %", [serverCpu]), graph("Server memory and disk %", [serverMem, serverDisk]), graph("Heartbeats a minute", [apiBeat, workerBeat])],
        [graph("Database CPU %", [dbCpu]), graph("Database free storage (bytes)", [dbFree]), graph("Database connections", [dbConnections])],
        [graph("Oldest waiting task (seconds)", [taskAge], 12), new cw.AlarmStatusWidget({ title: "Alarms", width: 12, height: 6, alarms: this.node.findAll().filter((c): c is cw.Alarm => c instanceof cw.Alarm) })],
      ],
    });

    // ── Money: a tripwire, not a limit ───────────────────────────────────────
    const tell = (notificationType: string, threshold: number) => ({
      notification: { notificationType, comparisonOperator: "GREATER_THAN", threshold, thresholdType: "PERCENTAGE" },
      subscribers: [{ subscriptionType: "SNS", address: this.alarmTopic.topicArn }],
    });
    new budgets.CfnBudget(this, "Budget", {
      budget: { budgetName: `${cfg.name}-monthly`, budgetType: "COST", timeUnit: "MONTHLY", budgetLimit: { amount: cfg.budgetUsd, unit: "USD" } },
      notificationsWithSubscribers: [tell("ACTUAL", 80), tell("ACTUAL", 100), tell("FORECASTED", 100)],
    });

    // ── Who changed what in the account, kept 90 days ────────────────────────
    const trailBucket = new s3.Bucket(this, "TrailBucket", {
      bucketName: `${cfg.name}-trail-${cfg.account}-usw2`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL, encryption: s3.BucketEncryption.S3_MANAGED, enforceSSL: true,
      lifecycleRules: [{ expiration: cdk.Duration.days(90) }],
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    new cloudtrail.Trail(this, "Trail", { trailName: cfg.name, bucket: trailBucket, isMultiRegionTrail: true, includeGlobalServiceEvents: true, enableFileValidation: true });

    new cdk.CfnOutput(this, "AlarmTopic", { value: this.alarmTopic.topicArn });
  }
}
