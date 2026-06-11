import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as events from 'aws-cdk-lib/aws-events';
import * as events_targets from 'aws-cdk-lib/aws-events-targets';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
// NOTE: @aws-cdk/aws-lambda-python-alpha is an alpha/experimental construct library.
// Its API may have breaking changes between CDK versions. Pin the version in package.json
// and review the changelog before upgrading: https://github.com/aws/aws-cdk/tree/main/packages/%40aws-cdk/aws-lambda-python-alpha
import * as python from '@aws-cdk/aws-lambda-python-alpha';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import * as sns from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { config } from '../../config';

interface DataPipelineProps {
  resultsBucket: s3.Bucket;
  errorTopic: sns.Topic;
}

/**
 * Scheduled Step Functions pipeline:
 *
 *  EventBridge (cron) ──► StateMachine
 *    1. Invoke Lambda A
 *    2. Choice: results == true?
 *       No  → Wait 60 s → back to step 1
 *       Yes → Map: for each order → Invoke Lambda B
 *                   Catch error   → SNS publish → continue (so other orders still run)
 */
export class DataPipeline extends Construct {
  constructor(scope: Construct, id: string, props: DataPipelineProps) {
    super(scope, id);

    // ── Lambda A ────────────────────────────────────────────────────────────
    const lambdaALogGroup = new logs.LogGroup(this, 'LambdaALogGroup', {
      logGroupName: '/aws/lambda/lambda-a',
      retention: config.logRetentionDays as logs.RetentionDays,
      removalPolicy: config.logRemovalPolicy,
    });

    // No requirements.txt — plain Function is sufficient
    const lambdaA = new lambda.Function(this, 'LambdaA', {
      functionName: 'lambda-a',
      runtime: lambda.Runtime.PYTHON_3_11,
      handler: 'app.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../../src/lambda_a')),
      timeout: cdk.Duration.seconds(config.lambda.timeoutSeconds),
      memorySize: config.lambda.memorySize,
      logGroup: lambdaALogGroup,
    });

    // ── Lambda B ────────────────────────────────────────────────────────────
    const lambdaBLogGroup = new logs.LogGroup(this, 'LambdaBLogGroup', {
      logGroupName: '/aws/lambda/lambda-b',
      retention: config.logRetentionDays as logs.RetentionDays,
      removalPolicy: config.logRemovalPolicy,
    });

    const lambdaB = new python.PythonFunction(this, 'LambdaB', {
      functionName: 'lambda-b',
      runtime: lambda.Runtime.PYTHON_3_11,
      entry: path.join(__dirname, '../../../src/lambda_b'),
      index: 'app.py',
      handler: 'lambda_handler',
      environment: {
        LOG_BUCKET: props.resultsBucket.bucketName,
        PRESIGNED_URL_EXPIRY_SECONDS: String(config.lambda.presignedUrlExpirySeconds),
      },
      timeout: cdk.Duration.seconds(config.lambda.timeoutSeconds),
      memorySize: config.lambda.memorySize,
      logGroup: lambdaBLogGroup,
    });

    props.resultsBucket.grantPut(lambdaB);

    // ── Step Functions tasks ─────────────────────────────────────────────────

    const invokeLambdaA = new tasks.LambdaInvoke(this, 'InvokeLambdaA', {
      lambdaFunction: lambdaA,
      outputPath: '$.Payload',
    });

    const waitForResults = new sfn.Wait(this, 'WaitForResults', {
      time: sfn.WaitTime.duration(cdk.Duration.seconds(config.dataPipeline.resultsPollIntervalSeconds)),
    });

    const publishError = new tasks.SnsPublish(this, 'PublishError', {
      topic: props.errorTopic,
      message: sfn.TaskInput.fromJsonPathAt('$'),
      subject: 'Order rejected – Lambda B error',
      resultPath: sfn.JsonPath.DISCARD,
    });

    const invokeLambdaB = new tasks.LambdaInvoke(this, 'InvokeLambdaB', {
      lambdaFunction: lambdaB,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      outputPath: '$.Payload',
    }).addCatch(publishError, {
      errors: ['States.ALL'],
      resultPath: '$.error',
    });

    const processOrders = new sfn.Map(this, 'ProcessOrders', {
      itemsPath: '$.orders',
      maxConcurrency: config.dataPipeline.lambdaBMaxConcurrency,
    }).itemProcessor(invokeLambdaB);

    const checkResults = new sfn.Choice(this, 'ResultsReady?')
      .when(sfn.Condition.booleanEquals('$.results', true), processOrders)
      .otherwise(waitForResults);

    waitForResults.next(invokeLambdaA);
    invokeLambdaA.next(checkResults);

    // ── State machine ────────────────────────────────────────────────────────
    const stateMachine = new sfn.StateMachine(this, 'StateMachine', {
      stateMachineName: 'order-data-pipeline',
      definitionBody: sfn.DefinitionBody.fromChainable(invokeLambdaA),
      timeout: cdk.Duration.hours(config.dataPipeline.stateMachineTimeoutHours),
    });

    // ── EventBridge scheduler ─────────────────────────────────────────────────
    new events.Rule(this, 'ScheduleRule', {
      ruleName: 'order-pipeline-schedule',
      description: 'Trigger the order data pipeline every hour',
      schedule: events.Schedule.rate(cdk.Duration.minutes(config.dataPipeline.scheduleMinutes)),
      targets: [new events_targets.SfnStateMachine(stateMachine)],
    });
  }
}
