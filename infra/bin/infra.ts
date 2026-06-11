#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { InfraStack } from '../lib/infra-stack';
import { PipelineStack } from '../lib/pipeline-stack';
import { config } from '../config';

const app = new cdk.App();

const env = {
  account: config.account,
  region: config.region,
};

const infraStack = new InfraStack(app, 'EntrixInfraStack', {
  env,
  description: 'Entrix energy auction platform – API, pipeline, and data infrastructure',
});

new PipelineStack(app, 'EntrixPipelineStack', {
  env,
  description: 'CodePipeline – deploys EntrixInfraStack from GitHub master',
  notifierFn: infraStack.notifierFn,
});
