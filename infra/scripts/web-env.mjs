// Escribe apps/web/.env.awsdev.local con las salidas públicas de `cdk deploy` (región, URL de la API
// y, si hay cuentas, el User Pool y su cliente público). No contiene secretos; igual queda fuera de
// git (.env*). Sin User Pool, la web juega sin cuentas con un ID anónimo por navegador.
// Uso: node infra/scripts/web-env.mjs [infra/cdk-outputs.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const file = resolve(process.argv[2] ?? resolve(root, 'infra/cdk-outputs.json'));
const outputs = JSON.parse(readFileSync(file, 'utf8'))['SnacHunters-dev'];
if (!outputs?.ApiUrl) throw new Error(`Faltan salidas de SnacHunters-dev en ${file}`);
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
  'VITE_SHOW_DEV=true',
  '',
].join('\n');
const target = resolve(root, 'apps/web/.env.awsdev.local');
writeFileSync(target, env);
console.log(`Escrito ${target} (${auth ? 'con cuentas Cognito' : 'sin cuentas'})`);
