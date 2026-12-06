// Prueba de humo de un stage desplegado: solo lecturas, no crea partidas ni eventos (seguro en prod).
// Uso: node infra/scripts/smoke.mjs prod
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const stage = process.argv[2] === 'dev' ? 'dev' : 'prod';
const infra = fileURLToPath(new URL('../', import.meta.url));
const file = `${infra}${stage === 'dev' ? 'cdk-outputs.json' : `cdk-outputs.${stage}.json`}`;
const out = JSON.parse(readFileSync(file, 'utf8'))[`SnacHunters-${stage}`];
const api = out.ApiUrl.replace(/\/$/, '');
const web = out.WebUrl;

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const health = await fetch(`${api}/health`);
const body = await health.json().catch(() => ({}));
check(
  'API /health -> 200 con los 9 monstruos',
  health.ok && body.monsters === 9,
  JSON.stringify(body),
);

const noId = await fetch(`${api}/games`);
check('API sin identidad -> 401', noId.status === 401, `status ${noId.status}`);

if (web) {
  const page = await fetch(web);
  const html = await page.text();
  check(
    'Web en CloudFront -> 200 con la app',
    page.ok && html.includes('id="root"'),
    `status ${page.status}`,
  );
  check(
    'Web con encabezados de seguridad (HSTS)',
    Boolean(page.headers.get('strict-transport-security')),
  );
  check('index.html sin caché', (page.headers.get('cache-control') ?? '').includes('no-cache'));
  const deep = await fetch(`${web}/alguna/ruta`);
  check('Ruta desconocida sirve la app (SPA)', deep.ok, `status ${deep.status}`);
  const js = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  const bundle = js && (await fetch(`${web}${js}`));
  const code = bundle ? await bundle.text() : '';
  check('La web compilada apunta a esta API', code.includes(new URL(api).host), js ?? 'sin bundle');

  const preflight = await fetch(`${api}/games`, {
    method: 'OPTIONS',
    headers: {
      Origin: web,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-player-id',
    },
  });
  check(
    'CORS permite el dominio de la web',
    preflight.headers.get('access-control-allow-origin') === web,
    preflight.headers.get('access-control-allow-origin') ?? 'sin encabezado',
  );
  const evil = await fetch(`${api}/health`, { headers: { Origin: 'https://evil.example' } });
  check('CORS rechaza otros orígenes', !evil.headers.get('access-control-allow-origin'));
}

if (stage === 'prod') {
  const stats = await fetch(`${api}/stats`, {
    headers: { 'X-Player-Id': '00000000-0000-4000-8000-000000000000' },
  });
  check(
    '/stats cerrado sin credenciales de AWS -> 403',
    stats.status === 403,
    `status ${stats.status}`,
  );
}

console.log(`\n${failures === 0 ? 'Todo OK' : `${failures} fallo(s)`}`);
process.exit(failures === 0 ? 0 : 1);
