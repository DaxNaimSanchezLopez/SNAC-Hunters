// Despliega un stage completo en AWS. Uso (desde la raíz del repo, con AWS_PROFILE apuntando a la
// cuenta del proyecto):
//   node infra/scripts/deploy.mjs dev   [opciones de cdk, p. ej. -c auth=true]
//   node infra/scripts/deploy.mjs prod  [-c alarmEmail=correo@dominio -c budgetUsd=10]
//
// dev:  despliega la API y escribe apps/web/.env.awsdev.local (la web sigue en Firebase).
// prod: despliega la API y la web en S3 + CloudFront. La web necesita la URL de la API al compilar,
//       así que la primera vez son dos pasadas: (1) crear la API, (2) compilar la web con su URL y
//       subirla. Las siguientes veces la URL ya se conoce y basta una pasada.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const infra = fileURLToPath(new URL('../', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
const [stage, ...extra] = process.argv.slice(2);
if (stage !== 'dev' && stage !== 'prod') {
  console.error('Uso: node infra/scripts/deploy.mjs <dev|prod> [opciones de cdk]');
  process.exit(1);
}
const stack = `SnacHunters-${stage}`;
const outputs = stage === 'dev' ? 'cdk-outputs.json' : `cdk-outputs.${stage}.json`;
const webDir = `apps/web/dist-${stage}`;

function run(cmd, args, cwd = infra) {
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    // pnpm es un .cmd en Windows: necesita shell
    shell: cmd === 'pnpm' && process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`Falló: ${cmd} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
}

const cdk = (...args) => run(process.execPath, [require.resolve('aws-cdk/bin/cdk'), ...args]);
const deploy = () =>
  cdk(
    'deploy',
    stack,
    '-c',
    `stage=${stage}`,
    '--outputs-file',
    outputs,
    '--require-approval',
    'never',
    ...extra,
  );
const webEnv = () =>
  run(process.execPath, [fileURLToPath(new URL('./web-env.mjs', import.meta.url)), stage, outputs]);
const apiUrl = () => {
  const file = `${infra}${outputs}`;
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'))[stack]?.ApiUrl ?? null;
};

if (stage === 'dev') {
  deploy();
  webEnv();
} else {
  const buildWeb = () => {
    webEnv();
    run(
      'pnpm',
      [
        '--filter',
        '@snac-hunters/web',
        'exec',
        'vite',
        'build',
        '--mode',
        `aws${stage}`,
        '--outDir',
        `dist-${stage}`,
        '--emptyOutDir',
      ],
      root,
    );
  };
  if (!apiUrl()) {
    // Primera vez: sin build previo, para no subir una web que apunte a otra API
    rmSync(`${root}${webDir}`, { recursive: true, force: true });
    console.log(`\n[1/2] Creando la API de ${stack}...\n`);
    deploy();
    console.log(`\n[2/2] Compilando la web contra ${apiUrl()} y publicándola...\n`);
  }
  buildWeb();
  deploy();
  const out = JSON.parse(readFileSync(`${infra}${outputs}`, 'utf8'))[stack];
  console.log(`\nListo. Web: ${out.WebUrl}\nAPI: ${out.ApiUrl}`);
}
