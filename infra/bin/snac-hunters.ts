// Entry point de CDK. Uso: pnpm --filter @snac-hunters/infra synth -c stage=dev
import { App } from 'aws-cdk-lib';
import { SnacHuntersStack } from '../lib/snac-hunters-stack.js';

const app = new App();
const stage = app.node.tryGetContext('stage') === 'prod' ? 'prod' : 'dev';
// Orígenes de desarrollo: Vite local y los canales de vista previa de Firebase (no la URL pública)
const allowedOrigins =
  (app.node.tryGetContext('allowedOrigins') as string | undefined) ??
  'http://localhost:5173,https://snac-hunters-v0--*.web.app';
const hosting = String(app.node.tryGetContext('hosting') ?? 'false') === 'true';
// Cuentas con Cognito: apagadas por ahora (cada navegador juega con un ID anónimo)
const auth = String(app.node.tryGetContext('auth') ?? 'false') === 'true';

new SnacHuntersStack(app, `SnacHunters-${stage}`, {
  stage,
  allowedOrigins,
  hosting,
  auth,
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEPLOY_REGION ?? 'us-east-2',
  },
  tags: { project: 'snac-hunters', team: 'equipo-13', stage },
});
