// Prueba con escrituras de ensayo, solo contra el emulador en esta máquina.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const port = Number(process.env.PORT || 3000);
assert(Number.isInteger(port) && port > 0 && port < 65536);
const base = 'http://127.0.0.1:' + port;
const player = randomUUID();
const other = randomUUID();
async function call(path, status, body, id = player) {
  const res = await fetch(base + '/api' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Player-Id': id, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
  });
  assert.equal(res.status, status, path + ' HTTP ' + res.status);
  assert.match(res.headers.get('cache-control') ?? '', /no-store/);
  return res.json();
}

const web = await fetch(base + '/', { redirect: 'error' });
assert.equal(web.status, 200);
const html = await web.text();
assert.match(html, /SNAC Hunters/);
const bundle = html.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1];
assert(bundle);
const script = await fetch(base + bundle);
assert.equal(script.status, 200);
const js = await script.text();
assert.doesNotMatch(js, /execute-api\.|AMPLIFY_BACKEND_URL/);
assert.match(js, /["']\/api["']/);
assert.equal((await call('/health', 200, undefined, '')).ok, true);
await call('/games', 401, undefined, '');
await call('/stats', 403);
const game = await call('/games', 201, {});
const path = '/games/' + game.gameId;
await call(path, 404, undefined, other);
const action = { expectedVersion: 0, actions: [{ type: 'start', die: 'green' }] };
const first = await call(path + '/actions', 200, action);
assert.equal(first.version, 1);
assert.equal((await call(path + '/actions', 200, action)).replayed, true);
await call(path + '/actions', 409, {
  expectedVersion: 0,
  actions: [{ type: 'start', die: 'orange' }],
});
await call(path + '/actions', 404, action, other);
const saved = await call(path, 200);
assert.deepEqual(saved.actions, action.actions);
assert.equal(saved.score, first.score);
const { games } = await call('/games', 200);
assert.equal(games.length, 1);
assert.equal(games[0].gameId, game.gameId);
assert(!('seed' in games[0]) && !('actions' in games[0]));
assert.deepEqual((await call('/games', 200, undefined, other)).games, []);
// Dos clientes parten de la misma versión. Solo una acción puede prevalecer.
const race = await call('/games', 201, {});
const url = base + '/api/games/' + race.gameId + '/actions';
const responses = await Promise.all(
  ['green', 'orange'].map((die) =>
    fetch(url, {
      method: 'POST',
      headers: { 'X-Player-Id': player, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedVersion: 0, actions: [{ type: 'start', die }] }),
      redirect: 'error',
    }),
  ),
);
assert.deepEqual(responses.map((res) => res.status).sort(), [200, 409]);
assert.equal((await call('/games/' + race.gameId, 200)).version, 1);
const events = await call('/events', 202, {
  sessionId: randomUUID(),
  events: [{ type: 'test', at: Date.now(), data: { local: true } }],
});
assert.equal(events.accepted, 1);
console.log(
  'Todo OK · web, API, permisos, almacenamiento, reintentos, conflictos y eventos locales',
);
