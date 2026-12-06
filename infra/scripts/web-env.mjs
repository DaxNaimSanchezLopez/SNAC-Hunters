// Escribe apps/web/.env.aws<stage>.local con las salidas públicas de `cdk deploy` (región, URL de la
// API y, si hay cuentas, el User Pool y su cliente público). No contiene secretos; igual queda fuera
// de git (.env*). Sin User Pool, la web juega sin cuentas con un ID anónimo por navegador.
// Uso: node infra/scripts/web-env.mjs [dev|prod] [archivo de salidas, relativo a infra/]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const stage = process.argv[2] === 'prod' ? 'prod' : 'dev';
const file = resolve(
  root,
  'infra',
  process.argv[3] ?? (stage === 'dev' ? 'cdk-outputs.json' : `cdk-outputs.${stage}.json`),
);
const stack = `SnacHunters-${stage}`;
const outputs = JSON.parse(readFileSync(file, 'utf8'))[stack];
if (!outputs?.ApiUrl) throw new Error(`Faltan salidas de ${stack} en ${file}`);
const auth = Boolean(outputs.UserPoolId && outputs.UserPoolClientId);
const env = [
  '# Generado por infra/scripts/web-env.mjs a partir de las salidas de CDK (valores públicos)',
  `VITE_AWS_REGION=${outputs.Region ?? 'us-east-2'}`,
  `VITE_API_URL=${outputs.ApiUrl}`,
  ...(auth
    ? [
        `VITE_USER_POOL_ID=${outputs.UserPoolId}`,
        `VITE_USER_POOL_CLIENT_ID=${outputs.UserPoolClientId}`,
      ]
    : ['VITE_PLAYER_MODE=anonymous']),
  // El panel DEV solo en desarrollo: en producción no se muestra a los jugadores
  `VITE_SHOW_DEV=${stage === 'dev'}`,
  '',
].join('\n');
const target = resolve(root, `apps/web/.env.aws${stage}.local`);
writeFileSync(target, env);
console.log(`Escrito ${target} (${auth ? 'con cuentas Cognito' : 'sin cuentas'})`);
