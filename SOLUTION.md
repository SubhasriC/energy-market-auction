# Solution

## Architecture Overview

```
                        ┌──────────────────────────────────────────────┐
                        │               AWS (eu-west-1)                │
                        │                                              │
  Client                │  API Gateway                                 │
    │  POST /orders     │      │                                       │
    └──────────────────►│      V                                       │
                        │  post_lambda ──► DynamoDB (orders, 24h TTL)  │
                        └──────────────────────────────────────────────┘
                        ┌──────────────────────────────────────────────┐
                        │  EventBridge (every 'x' mins)                │
                        │      │                                       │
                        │      V                                       │
                        │  Step Functions                              │
                        │      │                                       │
                        │      ├── Invoke Lambda A                     │
                        │      │    │ results: false                   │
                        │      │    └── Wait 60s ──► retry             │
                        │      │    │ results: true                    │
                        │      └── Map                                 │
                        │           │                                  │
                        │           ├── Lambda B ──► S3                │
                        │           │   (accepted)   (order-results)   │
                        │           │                                  │
                        │           └── Lambda B error (rejected)      │
                        │                      │                       │
                        │                      ▼                       │
                        │              SNS ──► notifier_lambda         │
                        │                              │               │
                        └──────────────────────────────┼───────────────┘
                                                       V
                                                  Slack/Discord
```

---

## AWS Services

| Service | Purpose |
|---------|---------|
| **API Gateway** | REST API — accepts `POST /orders` |
| **Lambda** | post_lambda, Lambda A, Lambda B, notifier_lambda |
| **DynamoDB** | Order storage with 24-hour TTL |
| **S3** | Accepted order results (`order-results-{account}`) |
| **Step Functions** | Data pipeline orchestration  |
| **EventBridge** | Triggers pipeline every 15 minutes |
| **SNS** | Error notification bus |
| **CodePipeline** | CI/CD — deploys from GitHub on merge |
| **CodeBuild** | Build, test, synth and deploy stages |
| **CloudWatch Logs** | Lambda log groups (7-day retention) |

---

## Data Pipeline

Orchestrated by AWS Step Functions, triggered every 15 minutes by EventBridge:

1. **Invoke Lambda A** — polls the Auction Platform for results
2. **Choice** — `results: true` → proceed, `results: false` → wait 60s and retry
3. **Map** — fans out over each order, invoking Lambda B (max 5 concurrent)
4. **Lambda B** — saves accepted orders to S3; raises `ValueError` on rejected
5. **Catch** — any Lambda B error publishes to SNS → notifier Lambda → Slack/Discord

### State Machine Graph

![Step Functions State Machine](stepfunctions_graph.png)


---

## CI/CD Pipeline

```
Push to dev/master
    │
    ├── GitHub Actions
    │       ├── CDK construct tests 
    │       └── On pass → trigger CodePipeline
    │
    └── CodePipeline
            ├── Source  (GitHub)
            ├── Build   (npm ci, npm test, cdk synth)
            └── Deploy  (cdk deploy EntrixInfraStack)
```

Pipeline failures trigger a Slack/Discord notification via EventBridge → SNS → notifier Lambda.

---

## Infrastructure as Code

Built with **AWS CDK (TypeScript)**. Constructs are separated by concern:

```
infra/
├── config.ts                        # All environment settings in one place
├── bin/infra.ts                     # Entry point
└── lib/
    ├── infra-stack.ts               # Main application stack
    ├── pipeline-stack.ts            # CodePipeline stack
    └── constructs/
        ├── orders-table.ts          # DynamoDB
        ├── order-results-bucket.ts  # S3
        ├── orders-api.ts            # API Gateway + post_lambda
        ├── data-pipeline.ts         # Step Functions + Lambda A/B
        └── slack-notifier.ts        # SNS + notifier Lambda
```

All environment-specific values (memory, timeouts, schedule, log retention, removal policies) are centralised in `config.ts` and can be overridden per environment:

```bash
CDK_ENV=dev npx cdk deploy
```

---

## ⚠️ Disclaimer — Deploying from a Different Repository

Several AWS resources in this stack use fixed names (`orders` table, `lambda-a`, `order-results-{account}`, etc.). If this solution is deployed to the **same AWS account** from a different GitHub repository, these names will conflict with any existing deployment.

Before deploying from a new repo to the same account, either:

1. **Destroy the existing stacks first:**
   ```bash
   npx cdk destroy EntrixInfraStack EntrixPipelineStack
   ```

2. **Or update `config.ts`** with a unique prefix for all resource names to allow both deployments to coexist.

Additionally, update the following in `infra/config.ts` to match your own setup:
- `account` — your AWS account ID
- `github.owner` / `github.repo` — your GitHub username and repository name
- `github.connectionArn` — your own CodeStar connection ARN (create one in the AWS console)
- `github.branch` — your target branch
- `slackWebhookUrl` — your own Discord/Slack webhook URL

---

## Deploy

### Prerequisites

1. AWS credentials configured for `github-actions` IAM user to trigger CodePipeline(Created for ease, ideally IAM Role with GitHub OIDC would be better for security)
2. GitHub CodeConnection created in AWS console and set in `infra/config.ts`
3. Discord webhook URL set in `infra/config.ts` (For Slack, set the appropriate webhook URL and need to update the notifier Lambda code accordingly)

### Commands

```bash
cd infra
npm ci

npx cdk bootstrap aws://681604068363/eu-west-1

# Deploy pipeline first
npx cdk deploy EntrixPipelineStack
```

After the pipeline is deployed, all infra deployments are automatic on push to `master`.
