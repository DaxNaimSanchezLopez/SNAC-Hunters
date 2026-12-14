// Compilar la SPA sin depender de las variables de V1, incluso si las tiene la cuenta.
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
execFileSync(
  'pnpm',
  [
    '--filter',
    '@snac-hunters/web',
    'exec',
    'vite',
    'build',
    '--mode',
    'standby',
    '--outDir',
    '../standby/public',
  ],
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_API_URL: '/api',
      VITE_PLAYER_MODE: 'anonymous',
      VITE_SHOW_DEV: 'false',
      VITE_AWS_REGION: 'us-east-2',
      VITE_USER_POOL_ID: '',
      VITE_USER_POOL_CLIENT_ID: '',
      VITE_DEV_USER: '',
      VITE_FEATURES_OFF: '',
    },
  },
);

// Solo la ruta / debe producir index.html en los archivos estáticos de Amplify.
mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
renameSync(
  new URL('./public/index.html', import.meta.url),
  new URL('./dist/index.html', import.meta.url),
);
