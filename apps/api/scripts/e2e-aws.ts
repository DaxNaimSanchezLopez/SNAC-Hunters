// Prueba end-to-end contra el entorno dev real (API Gateway + Lambda + DynamoDB, y Cognito si está).
// Sin cuentas: usa dos IDs de jugador aleatorios (X-Player-Id), como dos navegadores distintos.
// Con Cognito: crea dos usuarios desechables (contraseña aleatoria que nunca se imprime ni se
// guarda) e inicia sesión con SRP real usando Amplify, igual que la web. En ambos casos verifica
// los criterios del servidor autoritativo. Uso (PowerShell):
//   $env:AWS_PROFILE='snac-dev'; pnpm --filter @snac-hunters/api exec tsx scripts/e2e-aws.ts
// Lee las salidas de infra/cdk-outputs.json.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  applyGameAction,
  availableDice,
  canReroll,
  canRerollAny,
  coveredSlots,
  finalScore,
  newGame,
  replayGame,
  validSlotsFor,
} from '@snac-hunters/engine';
import type { GameAction, GameState } from '@snac-hunters/engine';
import { gameData } from '../src/game.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const out = JSON.parse(readFileSync(resolve(root, 'infra/cdk-outputs.json'), 'utf8'))[
  'SnacHunters-dev'
] as Record<string, string>;
const API = out.ApiUrl!.replace(/\/$/, '');
const POOL = out.UserPoolId;
const CLIENT = out.UserPoolClientId;
const REGION = out.Region!;
const COGNITO = Boolean(POOL && CLIENT);

// Amplify vive en la web: se resuelve desde ahí para usar exactamente el mismo cliente
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let auth: any = null;
if (COGNITO) {
  const webRequire = createRequire(resolve(root, 'apps/web/package.json'));
  const load = (m: string) => import(pathToFileURL(webRequire.resolve(m)).href);
  const { Amplify } = await load('aws-amplify');
  auth = await load('aws-amplify/auth');
  Amplify.configure({ Auth: { Cognito: { userPoolId: POOL!, userPoolClientId: CLIENT! } } });
}

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const aws = (...args: string[]) =>
  execFileSync('aws', [...args, '--region', REGION, '--output', 'json'], { encoding: 'utf8' });

function createUser(tag: string): { email: string; password: string } {
  const email = `e2e-${tag}-${Date.now()}@example.com`;
  const password = `${randomBytes(18).toString('base64url')}aA1!`;
  aws(
    'cognito-idp',
    'admin-create-user',
    '--user-pool-id',
    POOL!,
    '--username',
    email,
    '--message-action',
    'SUPPRESS',
    '--user-attributes',
    `Name=email,Value=${email}`,
    'Name=email_verified,Value=true',
  );
  aws(
    'cognito-idp',
    'admin-set-user-password',
    '--user-pool-id',
    POOL!,
    '--username',
    email,
    '--password',
    password,
    '--permanent',
  );
  return { email, password };
}

async function tokenFor(user: { email: string; password: string }) {
  await auth.signOut().catch(() => undefined);
  const res = await auth.signIn({ username: user.email, password: user.password });
  if (!res.isSignedIn) throw new Error(`signIn incompleto: ${JSON.stringify(res.nextStep)}`);
  const session = await auth.fetchAuthSession();
  const token = session.tokens?.idToken;
  return { token: token!.toString(), sub: String(token!.payload.sub) };
}

/** Credencial de un jugador: JWT de Cognito, o un UUID de navegador si no hay cuentas. */
async function player(tag: string): Promise<{ token: string; sub: string }> {
  if (COGNITO) return tokenFor(createUser(tag));
  const id = randomUUID();
  return { token: id, sub: `player-${id}` };
}

async function call(method: string, path: string, token: string | null, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { [COGNITO ? 'Authorization' : 'X-Player-Id']: token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

/** Un cliente honesto: juega una ronda con el engine local y termina la partida. */
function playHonestly(seed: string): { actions: GameAction[]; final: GameState } {
  let s = newGame(gameData, seed);
  const actions: GameAction[] = [];
  const act = (a: GameAction) => {
    s = applyGameAction(s, a, gameData);
    actions.push(a);
  };
  act({ type: 'start', die: 'green' });
  act({ type: 'follow', node: 'c0n0' });
  for (let guard = 0; s.phase === 'combat' && guard < 30; guard++) {
    const combat = s.combat!;
    const die = availableDice(combat).find((d) => validSlotsFor(combat, d.id).length > 0);
    if (die) {
      act({
        type: 'combat',
        action: { type: 'assign', dieId: die.id, slot: validSlotsFor(combat, die.id)[0]! },
      });
    } else if (coveredSlots(combat) > 0) {
      act({ type: 'combat', action: { type: 'resolve', trophy: combat.monster.trophies[0] } });
    } else {
      const free = availableDice(combat).find(canReroll);
      act({
        type: 'combat',
        action: { type: 'reroll', dieIds: free && canRerollAny(combat) ? [free.id] : [] },
      });
    }
  }
  if (s.pendingTrophy) act({ type: 'keep', discard: null });
  act({ type: 'return' });
  act({ type: 'finish' });
  return { actions, final: s };
}

console.log(
  `API ${API}  región ${REGION}  identidad ${COGNITO ? `Cognito ${POOL}` : 'sin cuentas (X-Player-Id)'}\n`,
);
const alice = await player('a');
const bob = await player('b');
check(
  COGNITO ? 'login SRP real en Cognito (2 usuarios)' : '2 jugadores anónimos distintos',
  !!alice.token && !!bob.token && alice.sub !== bob.sub,
);

// 1. Sin identidad
const anon = await call('GET', '/games', null);
check('sin identidad -> 401', anon.status === 401, `status ${anon.status}`);
const forged = await call('GET', '/games', 'x.y.z');
check('identidad inválida -> 401', forged.status === 401, `status ${forged.status}`);

// 2. Crear partida con semilla del servidor
const created = await call('POST', '/games', alice.token, {});
const game = created.body as { gameId: string; seed: string; version: number };
check(
  'crear partida -> 201 con semilla del servidor',
  created.status === 201 && !!game.seed && game.version === 0,
  `status ${created.status}`,
);

// 3. Jugadas válidas guardadas en lotes
const { actions, final } = playHonestly(game.seed);
const first = actions.slice(0, 2);
const saved1 = await call('POST', `/games/${game.gameId}/actions`, alice.token, {
  expectedVersion: 0,
  actions: first,
});
check(
  'jugadas válidas -> 200',
  saved1.status === 200 && saved1.body.version === 2,
  `version ${saved1.body.version}`,
);

// 4. Reintento idempotente del mismo lote
const retry = await call('POST', `/games/${game.gameId}/actions`, alice.token, {
  expectedVersion: 0,
  actions: first,
});
check(
  'reintento del mismo lote -> 200 replayed sin duplicar',
  retry.status === 200 && retry.body.replayed === true && retry.body.version === 2,
);

// 5. Otra historia con versión vieja -> conflicto
const stale = await call('POST', `/games/${game.gameId}/actions`, alice.token, {
  expectedVersion: 0,
  actions: [{ type: 'start', die: 'orange' }],
});
check('versión vieja con otra jugada -> 409', stale.status === 409, `status ${stale.status}`);

// 6. Concurrencia: dos peticiones simultáneas desde la misma versión
const rest = actions.slice(2);
const [c1, c2] = await Promise.all([
  call('POST', `/games/${game.gameId}/actions`, alice.token, { expectedVersion: 2, actions: rest }),
  call('POST', `/games/${game.gameId}/actions`, alice.token, {
    expectedVersion: 2,
    actions: rest.slice(0, 1),
  }),
]);
const statuses = [c1.status, c2.status].sort();
check(
  'dos escrituras simultáneas: una gana, la otra 200-replayed o 409',
  statuses.includes(200) && statuses.every((s) => s === 200 || s === 409),
  statuses.join(','),
);
// Completa lo que falte (si ganó el lote corto)
let current = (await call('GET', `/games/${game.gameId}`, alice.token)).body as { version: number };
if (current.version < actions.length) {
  await call('POST', `/games/${game.gameId}/actions`, alice.token, {
    expectedVersion: current.version,
    actions: actions.slice(current.version),
  });
}

// 7. Persistencia y puntaje autoritativo
const reloaded = await call('GET', `/games/${game.gameId}`, alice.token);
const server = reloaded.body as {
  seed: string;
  actions: GameAction[];
  version: number;
  score: number;
  phase: string;
};
const replayScore = finalScore(replayGame(gameData, server.seed, server.actions), gameData);
check(
  'recuperar partida tras "recargar" -> mismas jugadas',
  reloaded.status === 200 && JSON.stringify(server.actions) === JSON.stringify(actions),
  `version ${server.version}/${actions.length}`,
);
check(
  'puntaje del servidor = replay local = cliente honesto',
  server.score === replayScore && server.score === finalScore(final, gameData),
  `server ${server.score}, replay ${replayScore}`,
);
const list = await call('GET', '/games', alice.token);
check('listar partidas propias la incluye', JSON.stringify(list.body).includes(game.gameId));

// 8. Jugada ilegal rechazada sin guardar
const g2 = (await call('POST', '/games', alice.token, {})).body as { gameId: string };
const illegal = await call('POST', `/games/${g2.gameId}/actions`, alice.token, {
  expectedVersion: 0,
  actions: [{ type: 'follow', node: 'c0n0' }],
});
const afterIllegal = (await call('GET', `/games/${g2.gameId}`, alice.token)).body as {
  version: number;
};
check(
  'jugada ilegal -> 422 y la partida no cambia',
  illegal.status === 422 && afterIllegal.version === 0,
  `status ${illegal.status}`,
);
const bad = await call('POST', `/games/${g2.gameId}/actions`, alice.token, {
  expectedVersion: 0,
  actions: [{ type: 'teleport' }],
});
check('payload inválido -> 400', bad.status === 400, `status ${bad.status}`);

// 9. Otro usuario no ve ni modifica la partida
const steal = await call('GET', `/games/${game.gameId}`, bob.token);
const hijack = await call('POST', `/games/${g2.gameId}/actions`, bob.token, {
  expectedVersion: 0,
  actions: [{ type: 'start', die: 'green' }],
});
const bobList = await call('GET', '/games', bob.token);
check('otro usuario: leer -> 404', steal.status === 404, `status ${steal.status}`);
check('otro usuario: escribir -> 404', hijack.status === 404, `status ${hijack.status}`);
check(
  'otro usuario: su lista no incluye partidas ajenas',
  !JSON.stringify(bobList.body).includes(game.gameId),
);

// 10. DynamoDB: el item existe con la clave del dueño
const item = JSON.parse(
  aws(
    'dynamodb',
    'get-item',
    '--table-name',
    out.TableName!,
    '--consistent-read',
    '--key',
    JSON.stringify({ pk: { S: `GAME#${alice.sub}` }, sk: { S: game.gameId } }),
  ),
) as { Item?: Record<string, { N?: string; S?: string }> };
check(
  'DynamoDB guarda la partida bajo GAME#<sub del dueño>',
  Number(item.Item?.version?.N) === actions.length,
  JSON.stringify(item.Item ?? {}),
);

if (auth) await auth.signOut().catch(() => undefined);
console.log(
  `\n${failures === 0 ? 'Todo OK' : `${failures} fallo(s)`}  partida ${game.gameId}  dueño ${alice.sub}`,
);
process.exit(failures === 0 ? 0 : 1);
