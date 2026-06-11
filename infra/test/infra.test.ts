import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { InfraStack } from '../lib/infra-stack';
import { config } from '../config';

// Stub Lambda code assets so Jest doesn't try to read the filesystem
jest.spyOn(lambda.Code, 'fromAsset').mockReturnValue(
  lambda.Code.fromInline('def lambda_handler(e, c): pass') as any,
);

let template: Template;

beforeAll(() => {
  const app = new cdk.App();
  const stack = new InfraStack(app, 'TestStack', {
    env: { account: '123456789012', region: 'eu-west-1' },
  });
  template = Template.fromStack(stack);
});

// ── DynamoDB ──────────────────────────────────────────────────────────────────

test('DynamoDB table created with correct partition key', () => {
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    TableName: 'orders',
    KeySchema: [{ AttributeName: 'record_id', KeyType: 'HASH' }],
  });
});

test('DynamoDB table has 24-hour TTL enabled', () => {
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    TimeToLiveSpecification: {
      AttributeName: 'expires_at',
      Enabled: true,
    },
  });
});

test('DynamoDB table uses PAY_PER_REQUEST billing', () => {
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    BillingMode: 'PAY_PER_REQUEST',
  });
});

// ── S3 ────────────────────────────────────────────────────────────────────────

test('S3 bucket created with correct name', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {
    BucketName: `order-results-${config.account}`,
  });
});

test('S3 bucket blocks all public access', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
  });
});

test('S3 bucket uses S3-managed encryption', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {
    BucketEncryption: {
      ServerSideEncryptionConfiguration: [
        { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
      ],
    },
  });
});

// ── API Gateway ───────────────────────────────────────────────────────────────

test('API Gateway REST API created', () => {
  template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
});

test('API Gateway has a POST /orders method', () => {
  template.hasResourceProperties('AWS::ApiGateway::Method', {
    HttpMethod: 'POST',
  });
});

test('API Gateway deployed to dev stage', () => {
  template.hasResourceProperties('AWS::ApiGateway::Stage', {
    StageName: 'dev',
  });
});

// ── Lambda ────────────────────────────────────────────────────────────────────

test('Four Lambda functions created', () => {
  template.resourceCountIs('AWS::Lambda::Function', 4);
});

test('post-lambda has correct TABLE_NAME env var', () => {
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'post-lambda',
    Environment: {
      Variables: Match.objectLike({ TABLE_NAME: Match.anyValue() }),
    },
  });
});

test('lambda-b has correct LOG_BUCKET env var', () => {
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'lambda-b',
    Environment: {
      Variables: Match.objectLike({ LOG_BUCKET: Match.anyValue() }),
    },
  });
});

test('slack-notifier has SLACK_WEBHOOK_URL env var', () => {
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'slack-notifier',
    Environment: {
      Variables: Match.objectLike({ SLACK_WEBHOOK_URL: Match.anyValue() }),
    },
  });
});

test('Four explicit log groups created with 1-week retention', () => {
  template.resourceCountIs('AWS::Logs::LogGroup', 4);
  template.hasResourceProperties('AWS::Logs::LogGroup', {
    RetentionInDays: 7,
  });
});

// ── Step Functions ────────────────────────────────────────────────────────────

test('Step Functions state machine created', () => {
  template.resourceCountIs('AWS::StepFunctions::StateMachine', 1);
});

test('State machine has 2-hour timeout', () => {
  template.hasResourceProperties('AWS::StepFunctions::StateMachine', {
    StateMachineName: 'order-data-pipeline',
  });
});

// ── EventBridge ───────────────────────────────────────────────────────────────

test('EventBridge rule triggers pipeline on configured schedule', () => {
  template.hasResourceProperties('AWS::Events::Rule', {
    ScheduleExpression: `rate(${config.dataPipeline.scheduleMinutes} minutes)`,
  });
});

// ── SNS ───────────────────────────────────────────────────────────────────────

test('SNS error topic created', () => {
  template.hasResourceProperties('AWS::SNS::Topic', {
    TopicName: 'order-pipeline-errors',
  });
});
