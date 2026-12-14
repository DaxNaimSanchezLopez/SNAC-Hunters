import { App } from 'aws-cdk-lib';
import { CfnRestApi, RestApi } from 'aws-cdk-lib/aws-apigateway';
import { SnacHuntersStack } from '../lib/snac-hunters-stack.js';

const app = new App();
const account = '020076478830';
const region = 'us-east-2';
if (process.env.CDK_DEFAULT_ACCOUNT !== account || process.env.CDK_DEFAULT_REGION !== region) {
  throw new Error('Use the SNAC Hunters standby account in us-east-2.');
}

const origin = app.node.tryGetContext('standbyOrigin') ?? '';
if (origin && !/^https:\/\/[a-z0-9-]+\.amplify\.app$/.test(origin)) {
  throw new Error('Set standbyOrigin to the exact Amplify HTTPS origin without a trailing slash.');
}

const stack = new SnacHuntersStack(app, 'SnacHunters-prod', {
  env: { account, region },
  stage: 'prod',
  hosting: false,
  auth: false,
  allowedOrigins: origin,
  webDir: 'apps/web/dist',
  monthlyBudgetUsd: 10,
  tags: { project: 'snac-hunters', stage: 'standby', team: 'equipo-13' },
});

// API Gateway applies an endpoint change only when the stage is redeployed.
const api = stack.node.findChild('Api') as RestApi;
const resource = api.node.defaultChild as CfnRestApi;
resource.disableExecuteApiEndpoint = !origin;
api.latestDeployment!.addToLogicalId({ endpointEnabled: Boolean(origin) });
