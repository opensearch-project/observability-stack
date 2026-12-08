import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';

/** A log group the stack owns, so deleting the stack removes it (Lambda's own would outlive the stack). */
export function functionLogGroup(scope: Construct, id: string): logs.LogGroup {
  return new logs.LogGroup(scope, `${id}Logs`, {
    retention: logs.RetentionDays.ONE_MONTH,
    removalPolicy: cdk.RemovalPolicy.DESTROY,
  });
}

/**
 * A Lambda execution role that can write to existing log groups but not create one. Lambda creates a missing group
 * when it writes, so a role with logs:CreateLogGroup recreates a function's group from the last invocation of a stack
 * delete, after CloudFormation removed it. The log permissions are inline in the role, not a separate policy
 * resource, so a stack delete can't remove them before the role. They cover only the stack's own groups, which
 * CloudFormation names <stack name>-<id>-<suffix>.
 */
export function lambdaRole(scope: Construct, id: string): iam.Role {
  // Pseudo parameters, not the synth-time names: the exported templates deploy under any stack name and account.
  const stackLogGroups = `arn:${cdk.Aws.PARTITION}:logs:${cdk.Aws.REGION}:${cdk.Aws.ACCOUNT_ID}:log-group:${cdk.Aws.STACK_NAME}-*`;
  return new iam.Role(scope, id, {
    assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    inlinePolicies: {
      logs: new iam.PolicyDocument({
        statements: [new iam.PolicyStatement({
          actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
          resources: [stackLogGroups],
        })],
      }),
    },
  });
}
