// Entry point de CDK. Uso: pnpm --filter @snac-hunters/infra synth -c stage=dev
// Producción: node infra/scripts/deploy.mjs prod (ver README, sección «Producción en AWS»)
import { App } from 'aws-cdk-lib';
import { SnacHuntersStack } from '../lib/snac-hunters-stack.js';

const app = new App();
const stage = app.node.tryGetContext('stage') === 'prod' ? 'prod' : 'dev';
const isProd = stage === 'prod';
// dev: Vite local y los canales de vista previa de Firebase. prod: ningún origen extra; el stack
// agrega por su cuenta el dominio de CloudFront que sirve la web.
const allowedOrigins =
  (app.node.tryGetContext('allowedOrigins') as string | undefined) ??
  (isProd ? '' : 'http://localhost:5173,https://snac-hunters-v0--*.web.app');
// prod publica la web en S3 + CloudFront; dev la sirve Firebase salvo que se pida -c hosting=true
const hosting = String(app.node.tryGetContext('hosting') ?? String(isProd)) === 'true';
// Cuentas con Cognito: apagadas por ahora (cada navegador juega con un ID anónimo)
const auth = String(app.node.tryGetContext('auth') ?? 'false') === 'true';
// Carpeta con el build de la web que se sube a S3 (relativa a la raíz del repo)
const webDir = (app.node.tryGetContext('webDir') as string | undefined) ?? `apps/web/dist-${stage}`;
// Correo para alarmas y presupuesto (opcional): sin él, las alarmas existen pero nadie las recibe
const alarmEmail = (app.node.tryGetContext('alarmEmail') as string | undefined) || undefined;
const monthlyBudgetUsd = Number(app.node.tryGetContext('budgetUsd') ?? 10);

new SnacHuntersStack(app, `SnacHunters-${stage}`, {
  stage,
  allowedOrigins,
  hosting,
  auth,
  webDir,
  alarmEmail,
  monthlyBudgetUsd,
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEPLOY_REGION ?? 'us-east-2',
  },
  tags: { project: 'snac-hunters', team: 'equipo-13', stage },
});
