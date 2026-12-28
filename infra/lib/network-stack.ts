import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Construct } from "constructs";
import { cfg } from "./config.ts";

/** The VPC: a public subnet for the server, private subnets with no route out for the database. */
export class NetworkStack extends cdk.Stack {
  readonly vpc: ec2.Vpc;
  readonly boxSg: ec2.SecurityGroup;
  readonly dbSg: ec2.SecurityGroup;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    this.vpc = new ec2.Vpc(this, "Vpc", {
      vpcName: cfg.name,
      ipAddresses: ec2.IpAddresses.cidr("10.20.0.0/16"),
      availabilityZones: [cfg.zoneA, cfg.zoneB],
      natGateways: 0, // the server has its own public address; the database needs no way out
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24, mapPublicIpOnLaunch: false },
        { name: "db", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
      gatewayEndpoints: { s3: { service: ec2.GatewayVpcEndpointAwsService.S3 } }, // file traffic stays inside AWS
    });

    this.boxSg = new ec2.SecurityGroup(this, "BoxSg", {
      vpc: this.vpc, securityGroupName: `${cfg.name}-box`, description: "JobWatch server: HTTPS in, anything out", allowAllOutbound: true,
    });
    this.boxSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), "HTTPS");
    this.boxSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.udp(443), "HTTP/3");
    this.boxSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), "certificate check and the redirect to HTTPS");

    this.dbSg = new ec2.SecurityGroup(this, "DbSg", {
      vpc: this.vpc, securityGroupName: `${cfg.name}-db`, description: "JobWatch database: PostgreSQL from the server only", allowAllOutbound: false,
    });
    this.dbSg.addIngressRule(this.boxSg, ec2.Port.tcp(5432), "the server");
  }
}
