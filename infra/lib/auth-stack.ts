import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";
import { cfg } from "./config.ts";

/**
 * Sign-in for the website. Email and password, authenticator-app codes; no text messages (the owner, 2026-12-27:
 * "remove phone if needed, we will add it later").
 *
 * What cannot be changed after a pool is made is chosen so nothing has to be rebuilt:
 *   - the user name is the person's JobWatch id (today's Firebase uid), so every token carries it and ids never change;
 *   - a verified email signs in as an alias of it;
 *   - a phone number is allowed as a second alias, unused until a text-message sender is registered.
 */
export class AuthStack extends cdk.Stack {
  readonly pool: cognito.UserPool;
  readonly webClient: cognito.UserPoolClient;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    this.pool = new cognito.UserPool(this, "Pool", {
      userPoolName: `${cfg.name}-${cfg.stage}`,
      signInAliases: { username: true, email: true, phone: true },
      signInCaseSensitive: false,
      selfSignUpEnabled: false, // accounts are made through the API (invite codes), not straight against the pool
      autoVerify: { email: true, phone: false },
      standardAttributes: { email: { required: true, mutable: true }, phoneNumber: { required: false, mutable: true } },
      // The person's JobWatch id exactly as their data has it (the pool itself keeps names in lower case). Set once,
      // when the server makes the account; it cannot be changed afterwards, by the person or by anyone.
      customAttributes: { uid: new cognito.StringAttribute({ mutable: false, minLen: 1, maxLen: 64 }) },
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { sms: false, otp: true },
      enableSmsRole: false,
      // (The site checks a reset code by offering it with a five-character password, src/aws/auth.ts: that works
      // under any policy, since Cognito allows no minimum below six.)
      passwordPolicy: { minLength: 8, requireLowercase: true, requireDigits: true, requireUppercase: false, requireSymbols: false, tempPasswordValidity: cdk.Duration.days(7) },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      // The email with a code (a password reset; verifying an address). Cognito's own wording speaks of "your
      // new account", which a person resetting a password does not have.
      userVerification: {
        emailSubject: "Your JobWatch code",
        emailBody: "Your JobWatch code is {####}. Enter it on the page that asked for it. It works for one hour. If you did not ask for a code, you can ignore this email.",
        emailStyle: cognito.VerificationEmailStyle.CODE,
      },
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    this.webClient = this.pool.addClient("Web", {
      userPoolClientName: "web",
      generateSecret: false,
      // The site signs in by sending the password over TLS, as it did to Firebase, and refreshes with its token.
      authFlows: { userSrp: true, userPassword: true },
      disableOAuth: true,
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(30),
    });

    new cdk.CfnOutput(this, "UserPoolId", { value: this.pool.userPoolId });
    new cdk.CfnOutput(this, "WebClientId", { value: this.webClient.userPoolClientId });
  }
}
