# CDK end-to-end tests

`run.ts` deploys one exported template in a real AWS account and checks it:

1. Creates `ObsStack-<name>` from the template with `StackDisplayName`, `AdminRoleArns` (the caller's role) and, except on `serverless-easy`, `DeployDemoWorkload=false`.
2. Checks the Description marker, `FieldsReady` and `AlertMonitors` outputs.
3. Sends 20 OTLP logs, 20 spans (5 with span events, 5 with links) and a gauge to the pipeline.
4. Checks that all 20 logs and 20 spans are in OpenSearch, that the gauge is in Amazon Managed Service for Prometheus, that span events are stored as JSON on `optimized`, and that log retention is set on `serverless` and `serverless-easy`.
5. Deletes the stack and checks that no function log group is left.

If the pipeline fails to create with an internal error in OpenSearch Ingestion, which asks callers to retry, the stack is deleted and the run tries once more under a new name. It prints a table of checks and exits non-zero if any fails. A create takes 15 to 30 minutes, a delete up to 15.

## Run locally

```bash
cd aws/cdk
npm run export-templates -- --out /tmp/templates
AWS_REGION=us-east-1 npx ts-node test/e2e/run.ts --variant serverless --templates /tmp/templates
```

`--variant` is `domain`, `optimized`, `serverless` or `serverless-easy`. `--keep` leaves the stack in place. The template is uploaded to `obs-stack-e2e-<account>-<region>`, created on first use.

## In CI

`.github/workflows/cdk-e2e.yml` runs every variant in parallel on pushes to `main` that touch `aws/cdk`, nightly, on demand, and before each release.

### Security boundary

- **No stored keys:** the jobs that deploy get short-lived credentials (at most 3 hours) for one role, through GitHub OIDC.
- **Who can assume the role:** only jobs running in this repository's `cdk-e2e` environment. The role's trust policy requires the token's subject to be exactly `repo:opensearch-project/observability-stack:environment:cdk-e2e`; a token from any other repository, fork, branch or environment doesn't match.
- **Who can run in the environment:** the environment's deployment rules allow only `main` and `v*` tags. A workflow changed on another branch can't enter it, and only maintainers can push to `main` or create tags. Required reviewers on the environment add a manual approval to every run.
- **Pull requests:** the workflow has no `pull_request` trigger, so no pull request, from this repository or a fork, runs a deploy job or gets credentials. A fork's workflow can't read this repository's secrets.
- **What the role can do:** CloudFormation, OpenSearch Service, OpenSearch Serverless, OpenSearch Ingestion, Amazon Managed Service for Prometheus, Lambda, CloudWatch Logs, EC2 and SSM parameter reads; IAM only on `ObsStack-*` roles and instance profiles; S3 only on the `obs-stack-e2e-<account>-*` template bucket. Use an account that holds nothing else.
- **What runs:** the stacks are created from templates the workflow exports from the same commit.

### Cleanup

Every stack is tagged `obs-stack-e2e=true` and `obs-stack-e2e-run=<run>-<attempt>-<variant>`.

- `run.ts` deletes its stack when it finishes, passes or fails.
- A workflow step that runs even when the job fails, times out or is cancelled runs `cleanup.ts --run <id>` and deletes that job's stacks.
- Each run starts with `cleanup.ts --older-than-hours 3`, which deletes test stacks an earlier run left, and deletes again a stack whose delete failed.
- Template uploads expire from the bucket after a day.

`cleanup.ts` only touches stacks named `ObsStack-e2e-*` with the `obs-stack-e2e=true` tag.

### Setup

1. Deploy `ci-role.yaml` in the account CI should use. It creates the GitHub OIDC provider (`CreateOidcProvider=false` if the account has one) and the role.

   ```bash
   aws cloudformation deploy --stack-name obs-stack-e2e-ci-role --template-file ci-role.yaml --capabilities CAPABILITY_IAM
   ```

2. In the repository settings, create the `cdk-e2e` environment. Under deployment branches and tags, allow only the `main` branch and the `v*` tag pattern. Optionally add required reviewers.
3. In the `cdk-e2e` environment, add the secrets `E2E_ROLE_ARN` (the stack's `RoleArn` output) and `E2E_REGION`.

Without the `E2E_ROLE_ARN` secret the deploy jobs are skipped.

## In a fork

Run `run.ts` locally with credentials for your own account (see above), or run the workflow in your fork against your account:

1. Deploy `ci-role.yaml` with `Repository=<you>/observability-stack`.
2. Create the `cdk-e2e` environment in your fork, limited to the branches you run from.
3. Add the `E2E_ROLE_ARN` and `E2E_REGION` secrets to your fork's `cdk-e2e` environment, then run the workflow from its Actions tab.
