import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
// NOTE: @aws-cdk/aws-lambda-python-alpha is an alpha/experimental construct library.
// Its API may have breaking changes between CDK versions. Pin the version in package.json
// and review the changelog before upgrading: https://github.com/aws/aws-cdk/tree/main/packages/%40aws-cdk/aws-lambda-python-alpha
import * as python from '@aws-cdk/aws-lambda-python-alpha';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { Construct } from 'constructs';
import { config } from '../../config';

interface OrdersApiProps {
  table: dynamodb.Table;
}

/**
 * REST API (API Gateway + Lambda) that accepts POST /orders requests
 * and persists them to DynamoDB.
 */
export class OrdersApi extends Construct {
  public readonly api: apigateway.RestApi;

  constructor(scope: Construct, id: string, props: OrdersApiProps) {
    super(scope, id);

    const logGroup = new logs.LogGroup(this, 'PostLambdaLogGroup', {
      logGroupName: '/aws/lambda/post-lambda',
      retention: config.logRetentionDays as logs.RetentionDays,
      removalPolicy: config.logRemovalPolicy,
    });

    const postLambda = new python.PythonFunction(this, 'PostLambda', {
      functionName: 'post-lambda',
      runtime: lambda.Runtime.PYTHON_3_11,
      entry: path.join(__dirname, '../../../src/post_lambda'),
      index: 'app.py',
      handler: 'lambda_handler',
      environment: {
        TABLE_NAME: props.table.tableName,
      },
      timeout: cdk.Duration.seconds(config.lambda.timeoutSeconds),
      memorySize: config.lambda.memorySize,
      logGroup,
    });

    props.table.grantWriteData(postLambda);

    this.api = new apigateway.RestApi(this, 'Api', {
      restApiName: 'orders-api',
      description: 'Accepts auction orders and stores them for processing',
      cloudWatchRole: true,
      deployOptions: {
        stageName: config.apiGateway.stageName,
        loggingLevel: config.apiGateway.loggingLevel,
      },
    });

    const orders = this.api.root.addResource('orders');
    orders.addMethod('POST', new apigateway.LambdaIntegration(postLambda));
  }
}
