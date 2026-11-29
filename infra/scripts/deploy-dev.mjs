import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const infra = fileURLToPath(new URL('../', import.meta.url));
const generator = fileURLToPath(new URL('./web-env.mjs', import.meta.url));
const outputs = 'cdk-outputs.json';

function runNode(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: infra,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.signal) console.error(`Proceso interrumpido por ${result.signal}: ${script}`);
  return result.status ?? 1;
}

const deployStatus = runNode(require.resolve('aws-cdk/bin/cdk'), [
  'deploy',
  'SnacHunters-dev',
  '--outputs-file',
  outputs,
  '--require-approval',
  'never',
  ...process.argv.slice(2),
]);

process.exitCode = deployStatus === 0 ? runNode(generator, [outputs]) : deployStatus;
