import * as cdk from 'aws-cdk-lib';
import * as codepipeline from 'aws-cdk-lib/aws-codepipeline';
import * as codepipeline_actions from 'aws-cdk-lib/aws-codepipeline-actions';
import * as codebuild from 'aws-cdk-lib/aws-codebuild';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sns_subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as events from 'aws-cdk-lib/aws-events';
import { Construct } from 'constructs';
import { config } from '../config';
import * as logs from 'aws-cdk-lib/aws-logs';

interface PipelineStackProps extends cdk.StackProps {
  notifierFn: lambda.IFunction;
}

/**
 * CodePipeline stack that deploys EntrixInfraStack from GitHub on every
 * merge to master.
 *
 * Stages:
 *  1. Source  – GitHub
 *  2. Build   – CodeBuild: install, test, cdk synth
 *  3. Deploy  – CodeBuild: cdk deploy --require-approval never
 *
 * Prerequisites (one-time manual steps):
 *  1. Create a CodeStar connection to GitHub in the AWS console and update
 *     config.github.connectionArn with the resulting ARN.
 *  2. Activate the connection (click "Update pending connection" in the console).
 */
export class PipelineStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: PipelineStackProps) {
    super(scope, id, props);

    // ── Artifacts ─────────────────────────────────────────────────────────────
    const sourceArtifact = new codepipeline.Artifact('SourceArtifact');
    const buildArtifact = new codepipeline.Artifact('BuildArtifact');

    // ── Source — GitHub ───────────────────────────────────────────────────────
    const sourceAction = new codepipeline_actions.CodeStarConnectionsSourceAction({
      actionName: 'GitHub_Source',
      owner: config.github.owner,
      repo: config.github.repo,
      branch: config.github.branch,
      connectionArn: config.github.connectionArn,
      output: sourceArtifact,
      triggerOnPush: false,  // triggered explicitly by GitHub Actions after tests pass
    });

    // ── Build — install deps, run tests, synth ────────────────────────────────
    const buildProject = new codebuild.PipelineProject(this, 'BuildProject', {
      projectName: 'entrix-build',
      environment: {
        buildImage: codebuild.LinuxBuildImage.STANDARD_7_0,
        computeType: codebuild.ComputeType.SMALL,
        // privileged required for Docker — PythonFunction uses it during cdk synth
        // to install pip dependencies into the Lambda asset bundle
        privileged: true,
      },
      buildSpec: codebuild.BuildSpec.fromObject({
        version: '0.2',
        phases: {
          install: {
            'runtime-versions': { nodejs: '18' },
            commands: ['cd infra', 'npm ci'],
          },
          build: {
            commands: [
              'npm run build',
              'npm test',
              'npx cdk synth',
            ],
          },
        },
        artifacts: {
          'base-directory': 'infra/cdk.out',
          files: ['**/*'],
        },
      }),
    });

    const buildAction = new codepipeline_actions.CodeBuildAction({
      actionName: 'Build_and_Test',
      project: buildProject,
      input: sourceArtifact,
      outputs: [buildArtifact],
    });

    // ── Deploy — cdk deploy from synth output ─────────────────────────────────
    const deployProject = new codebuild.PipelineProject(this, 'DeployProject', {
      projectName: 'entrix-deploy',
      environment: {
        buildImage: codebuild.LinuxBuildImage.STANDARD_7_0,
        computeType: codebuild.ComputeType.SMALL,
      },
      buildSpec: codebuild.BuildSpec.fromObject({
        version: '0.2',
        phases: {
          install: {
            'runtime-versions': { nodejs: '18' },
            commands: ['cd infra', 'npm ci'],
          },
          build: {
            commands: [
              // BuildArtifact is extracted to $CODEBUILD_SRC_DIR_BuildArtifact
              'npx cdk deploy EntrixInfraStack --require-approval never --app $CODEBUILD_SRC_DIR_BuildArtifact',
            ],
          },
        },
      }),
    });

    deployProject.addToRolePolicy(new iam.PolicyStatement({
      actions: ['sts:AssumeRole'],
      resources: [`arn:aws:iam::${config.account}:role/cdk-*`],
    }));

    const deployAction = new codepipeline_actions.CodeBuildAction({
      actionName: 'Deploy_Dev',
      project: deployProject,
      input: sourceArtifact,
      extraInputs: [buildArtifact],
    });

    // ── Pipeline ──────────────────────────────────────────────────────────────
    const pipeline = new codepipeline.Pipeline(this, 'Pipeline', {
      pipelineName: 'entrix-deploy-pipeline',
      pipelineType: codepipeline.PipelineType.V2,
      stages: [
        { stageName: 'Source', actions: [sourceAction] },
        { stageName: 'Build',  actions: [buildAction] },
        { stageName: 'Deploy', actions: [deployAction] },
      ],
    });

    // ── Failure notification ──────────────────────────────────────────────────
    // Reuses the notifier Lambda from InfraStack
    const failureTopic = new sns.Topic(this, 'PipelineFailureTopic', {
      topicName: 'entrix-pipeline-failures',
      displayName: 'Entrix CodePipeline Failure Notifications',
    });

    failureTopic.addSubscription(
      new sns_subscriptions.LambdaSubscription(props.notifierFn),
    );

    // EventBridge rule: fires whenever any pipeline stage fails
    new events.Rule(this, 'PipelineFailureRule', {
      ruleName: 'entrix-pipeline-failure',
      description: 'Notify on CodePipeline stage failure',
      eventPattern: {
        source: ['aws.codepipeline'],
        detailType: ['CodePipeline Stage Execution State Change'],
        detail: {
          state: ['FAILED'],
          pipeline: [pipeline.pipelineName],
        },
      },
      targets: [new targets.SnsTopic(failureTopic)],
    });

    // ── Outputs ───────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'PipelineConsoleUrl', {
      description: 'CodePipeline console URL',
      value: `https://${config.region}.console.aws.amazon.com/codesuite/codepipeline/pipelines/${pipeline.pipelineName}/view`,
    });
  }
}
