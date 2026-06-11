import * as sns from 'aws-cdk-lib/aws-sns';
import * as subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
// NOTE: @aws-cdk/aws-lambda-python-alpha is an alpha/experimental construct library.
// Its API may have breaking changes between CDK versions. Pin the version in package.json
// and review the changelog before upgrading: https://github.com/aws/aws-cdk/tree/main/packages/%40aws-cdk/aws-lambda-python-alpha
import * as python from '@aws-cdk/aws-lambda-python-alpha';
import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { config } from '../../config';

interface SlackNotifierProps {
  webhookUrl: string;
}

/**
 * SNS topic + Lambda that forwards error notifications to a Slack/Discord webhook.
 * The webhook URL is passed in via props from config.ts.
 *
 * The Step Functions state machine publishes to `topic` whenever Lambda B fails.
 */
export class SlackNotifier extends Construct {
  public readonly topic: sns.Topic;
  public readonly notifierFn: lambda.IFunction;

  constructor(scope: Construct, id: string, props: SlackNotifierProps) {
    super(scope, id);

    this.topic = new sns.Topic(this, 'Topic', {
      topicName: 'order-pipeline-errors',
      displayName: 'Order Pipeline Error Notifications',
    });

    const logGroup = new logs.LogGroup(this, 'NotifierLambdaLogGroup', {
      logGroupName: '/aws/lambda/slack-notifier',
      retention: config.logRetentionDays as logs.RetentionDays,
      removalPolicy: config.logRemovalPolicy,
    });

    this.notifierFn = new python.PythonFunction(this, 'NotifierLambda', {
      functionName: 'slack-notifier',
      runtime: lambda.Runtime.PYTHON_3_11,
      entry: path.join(__dirname, '../../../src/notifier_lambda'),
      index: 'app.py',
      handler: 'lambda_handler',
      environment: {
        SLACK_WEBHOOK_URL: props.webhookUrl,
      },
      timeout: cdk.Duration.seconds(config.lambda.timeoutSeconds),
      logGroup,
    });

    this.topic.addSubscription(new subscriptions.LambdaSubscription(this.notifierFn));
  }
}
