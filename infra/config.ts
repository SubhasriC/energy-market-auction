import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';

type Environment = 'dev';

export interface EnvironmentConfig {
  account: string;
  region: string;
  slackWebhookUrl: string;
  github: {
    owner: string;
    repo: string;
    branch: string;
    connectionArn: string;
  };
  lambda: {
    memorySize: number;
    timeoutSeconds: number;
    presignedUrlExpirySeconds: number;
  };
  dynamodb: {
    removalPolicy: cdk.RemovalPolicy;
  };
  s3: {
    removalPolicy: cdk.RemovalPolicy;
  };
  logRetentionDays: number;
  logRemovalPolicy: cdk.RemovalPolicy;
  apiGateway: {
    stageName: string;
    loggingLevel: apigateway.MethodLoggingLevel;
  };
  dataPipeline: {
    scheduleMinutes: number;
    resultsPollIntervalSeconds: number;
    stateMachineTimeoutHours: number;
    lambdaBMaxConcurrency: number;
  };
}

const configs: Record<Environment, EnvironmentConfig> = {
  dev: {
    account: '681604068363',
    region: 'eu-west-1',
    slackWebhookUrl: 'https://discord.com/api/webhooks/1514292602025803818/iboRN4wPQs49CVf7uHeAN9wjnD7adAgSjKIhSbm0NtNQej_UDxGdOw0T3ggoCIvJ5UOA',
    github: {
      owner: 'subhasric',
      repo: 'energy-market-auction',
      branch: 'dev',
      connectionArn: 'arn:aws:codeconnections:eu-west-1:681604068363:connection/c46df4fd-f234-4275-be91-af2cbafc1400',
    },
    lambda: {
      memorySize: 256,
      timeoutSeconds: 30,
      presignedUrlExpirySeconds: 60,
    },
    dynamodb: {
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    },
    s3: {
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    },
    logRetentionDays: 7,
    logRemovalPolicy: cdk.RemovalPolicy.DESTROY,
    apiGateway: {
      stageName: 'dev',
      loggingLevel: apigateway.MethodLoggingLevel.INFO,
    },
    dataPipeline: {
      scheduleMinutes: 15,
      resultsPollIntervalSeconds: 60,
      stateMachineTimeoutHours: 2,
      lambdaBMaxConcurrency: 5,
    },
  },
};

const env = (process.env.CDK_ENV ?? 'dev') as Environment;
export const config = configs[env];
