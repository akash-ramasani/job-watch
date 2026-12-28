// Numbers for the alarms (namespace "JobWatch"). A failed send is logged and forgotten: metrics never break work.
import { CloudWatchClient, PutMetricDataCommand } from "@aws-sdk/client-cloudwatch";

let client = null;

/** @param {Record<string, number>} values  name -> value */
export async function putMetrics(cfg, values, unit = "Count") {
  if (process.env.METRICS === "off") return;
  try {
    client ||= new CloudWatchClient({ region: cfg.region });
    await client.send(new PutMetricDataCommand({
      Namespace: "JobWatch",
      MetricData: Object.entries(values).map(([MetricName, Value]) => ({ MetricName, Value, Unit: MetricName.endsWith("Seconds") ? "Seconds" : unit, Timestamp: new Date() })),
    }));
  } catch (e) {
    console.error(JSON.stringify({ at: new Date().toISOString(), event: "metrics.error", error: e.message }));
  }
}
