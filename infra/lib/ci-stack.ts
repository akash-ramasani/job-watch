import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";
import { cfg } from "./config.ts";

interface Props extends cdk.StackProps { repo: ecr.Repository; instance: ec2.Instance; deployDocument: string }

/**
 * GitHub Actions deploys without any AWS key stored in GitHub: it shows AWS a short-lived token that says which
 * repository and branch it is running for, and may then do two things: push an image, and run the one deploy
 * command on the server. It cannot change infrastructure.
 */
export class CiStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props);

    const github = new iam.CfnOIDCProvider(this, "GitHub", {
      url: "https://token.actions.githubusercontent.com",
      clientIdList: ["sts.amazonaws.com"],
    });

    const role = new iam.Role(this, "Deploy", {
      roleName: `${cfg.name}-deploy`,
      description: "GitHub Actions on main of the JobWatch repository: push an image, run the deploy command",
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(github.attrArn, {
        StringEquals: {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": `repo:${cfg.repo}:ref:refs/heads/main`,
        },
      }),
    });

    props.repo.grantPullPush(role);
    role.addToPolicy(new iam.PolicyStatement({
      sid: "RunTheDeployCommand",
      actions: ["ssm:SendCommand"],
      resources: [
        `arn:aws:ssm:${cfg.region}:${cfg.account}:document/${props.deployDocument}`,
        `arn:aws:ec2:${cfg.region}:${cfg.account}:instance/${props.instance.instanceId}`,
      ],
    }));
    role.addToPolicy(new iam.PolicyStatement({
      sid: "ReadTheResult",
      actions: ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations"],
      resources: ["*"],
    }));

    // The image is built on Amazon's public copy of the Node.js base image. Signed-in pulls are not held to the
    // small anonymous allowance GitHub's shared runners exhaust ("toomanyrequests", 2026-12-27).
    role.addToPolicy(new iam.PolicyStatement({
      sid: "SignInToThePublicRegistry",
      actions: ["ecr-public:GetAuthorizationToken", "sts:GetServiceBearerToken"],
      resources: ["*"],
    }));

    new cdk.CfnOutput(this, "DeployRole", { value: role.roleArn, description: "GitHub repository variable AWS_DEPLOY_ROLE" });
  }
}
