import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { OrdersTable } from './constructs/orders-table';
import { OrderResultsBucket } from './constructs/order-results-bucket';
import { OrdersApi } from './constructs/orders-api';
import { SlackNotifier } from './constructs/slack-notifier';
import { DataPipeline } from './constructs/data-pipeline';
import { config } from '../config';

/**
 * Main infrastructure stack for the Entrix energy auction platform.
 *
 * Resources created:
 *  - DynamoDB table  (orders, 24-hour TTL)
 *  - S3 bucket       (order-results)
 *  - API Gateway + post_lambda  (POST /orders)
 *  - Step Functions data pipeline  (Lambda A → Lambda B fan-out)
 *  - EventBridge rule  (hourly trigger)
 *  - SNS + notifier Lambda  (Lambda B error → Slack)
 */
export class InfraStack extends cdk.Stack {
  public readonly notifierFn: lambda.IFunction;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const ordersTable = new OrdersTable(this, 'OrdersTable');

    const orderResultsBucket = new OrderResultsBucket(this, 'OrderResultsBucket');

    const slackNotifier = new SlackNotifier(this, 'SlackNotifier', {
      webhookUrl: config.slackWebhookUrl,
    });
    this.notifierFn = slackNotifier.notifierFn;

    new OrdersApi(this, 'OrdersApi', {
      table: ordersTable.table,
    });

    new DataPipeline(this, 'DataPipeline', {
      resultsBucket: orderResultsBucket.bucket,
      errorTopic: slackNotifier.topic,
    });

    // ── Outputs ───────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'ApiUrl', {
      description: 'Orders API endpoint',
      value: `${this.stackName} – see API Gateway console for the invoke URL`,
    });

    new cdk.CfnOutput(this, 'OrdersTableName', {
      description: 'DynamoDB orders table name',
      value: ordersTable.table.tableName,
    });

    new cdk.CfnOutput(this, 'ResultsBucketName', {
      description: 'S3 bucket for accepted order results',
      value: orderResultsBucket.bucket.bucketName,
    });

    new cdk.CfnOutput(this, 'ErrorTopicArn', {
      description: 'SNS topic ARN for pipeline error notifications',
      value: slackNotifier.topic.topicArn,
    });
  }
}
