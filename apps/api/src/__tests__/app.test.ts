// Tests de integración: partidas autoritativas en servidor + configuración real de config/.
import { describe, it, expect, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import {
  applyGameAction,
  availableDice,
  canRerollAny,
  canReroll,
  coveredSlots,
  finalScore,
  loadGuide,
  loadTutorial,
  newGame,
  replayGame,
  validSlotsFor,
} from '@snac-hunters/engine';
import rawGuide from '@snac-hunters/config/guide.json';
import rawTutorial from '@snac-hunters/config/tutorial.json';
import type { GameAction, GameState } from '@snac-hunters/engine';
import { handleRequest } from '../app.js';
import { allowedOrigin } from '../cors.js';
import { headerOf, playerIdentity } from '../identity.js';
import {
  abilities,
  diceTable,
  gameConfig,
  gameData,
  monsters,
  quests,
  secretQuests,
} from '../game.js';
import { MemoryStore } from '../store.js';

interface GameBody {
  gameId: string;
  seed: string;
  version: number;
  actions: GameAction[];
  phase: string;
  score: number;
  replayed?: boolean;
}

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
});

const call = (method: string, path: string, body?: unknown, userId: string | null = 'u1') =>
  handleRequest(
    { method, path, body: body === undefined ? null : JSON.stringify(body), userId },
    store,
  );

async function create(userId = 'u1'): Promise<GameBody> {
  const res = await call('POST', '/games', {}, userId);
  expect(res.statusCode).toBe(201);
  return res.body as GameBody;
}

const append = (id: string, expectedVersion: number, actions: unknown[], userId = 'u1') =>
  call('POST', `/games/${id}/actions`, { expectedVersion, actions }, userId);

/** Simula a un cliente honesto con esa semilla: una ronda, asigna lo que puede y resuelve. */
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

describe('config/ real', () => {
  it('monstruos, dados, 30 cartas, misiones, game.json, tutorial y guía son válidos', () => {
    expect(monsters).toHaveLength(9);
    expect(Object.keys(diceTable)).toHaveLength(6);
    expect(abilities.filter((a) => a.kind === 'item')).toHaveLength(15);
    expect(abilities.filter((a) => a.kind === 'skill')).toHaveLength(15);
    expect(quests.filter((q) => q.kind === 'villager')).toHaveLength(16);
    expect(quests.filter((q) => q.kind === 'huntmaster')).toHaveLength(16);
    expect(secretQuests).toHaveLength(8);
    expect(gameConfig.player.maxHp).toBe(4);
    expect(loadTutorial(rawTutorial).length).toBeGreaterThan(0);
    expect(loadGuide(rawGuide).filter((l) => l.final)).toHaveLength(1);
  });
});

describe('crear y recuperar partidas', () => {
  it('POST /games crea la partida con una semilla elegida por el servidor', async () => {
    const res = await call('POST', '/games', { seed: 'favorable', score: 999 });
    const game = res.body as GameBody;
    expect(game.seed).not.toBe('favorable');
    expect(game).toMatchObject({ version: 0, actions: [], phase: 'setup', score: 0 });
    expect(game.gameId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('GET /games/{id} devuelve semilla y acciones; GET /games lista solo las propias', async () => {
    const mine = await create('u1');
    await create('u2');
    const one = await call('GET', `/games/${mine.gameId}`);
    expect(one.statusCode).toBe(200);
    expect(one.body).toMatchObject({ gameId: mine.gameId, seed: mine.seed, version: 0 });
    const list = await call('GET', '/games');
    const games = (list.body as { games: GameBody[] }).games;
    expect(games.map((g) => g.gameId)).toEqual([mine.gameId]);
    expect(games[0]).not.toHaveProperty('actions');
    expect(games[0]).not.toHaveProperty('seed');
  });
});

describe('acciones: el servidor es la autoridad', () => {
  it('re-simula y guarda; el puntaje lo calcula el servidor', async () => {
    const game = await create();
    const { actions, final } = playHonestly(game.seed);
    const res = await append(game.gameId, 0, actions);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      version: actions.length,
      phase: 'over',
      score: finalScore(final, gameData),
    });
    // Reconstruir semilla + acciones guardadas da el mismo estado
    const saved = (await call('GET', `/games/${game.gameId}`)).body as GameBody;
    expect(finalScore(replayGame(gameData, saved.seed, saved.actions), gameData)).toBe(saved.score);
  });

  it('una acción ilegal se rechaza (422) sin cambiar la partida', async () => {
    const game = await create();
    await append(game.gameId, 0, [{ type: 'start', die: 'green' }]);
    const res = await append(game.gameId, 1, [
      { type: 'follow', node: 'c0n0' },
      { type: 'combat', action: { type: 'trophy', index: 7, slot: 0 } },
    ]);
    expect(res.statusCode).toBe(422);
    expect(res.body).toMatchObject({ index: 1, version: 1 });
    const saved = (await call('GET', `/games/${game.gameId}`)).body as GameBody;
    expect(saved.version).toBe(1);
    expect(saved.actions).toHaveLength(1);
  });

  it('un reintento de la misma petición no aplica la jugada dos veces', async () => {
    const game = await create();
    const batch = [{ type: 'start', die: 'green' }];
    expect((await append(game.gameId, 0, batch)).statusCode).toBe(200);
    const retry = await append(game.gameId, 0, batch);
    expect(retry.statusCode).toBe(200);
    expect(retry.body).toMatchObject({ version: 1, replayed: true });
    expect(((await call('GET', `/games/${game.gameId}`)).body as GameBody).actions).toHaveLength(1);
  });

  it('una petición basada en una versión vieja no sobrescribe el progreso (409)', async () => {
    const game = await create();
    const { actions } = playHonestly(game.seed);
    await append(game.gameId, 0, actions.slice(0, 2));
    const stale = await append(game.gameId, 0, [{ type: 'start', die: 'orange' }]);
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toMatchObject({ version: 2 });
    const ahead = await append(game.gameId, 9, actions.slice(2, 3));
    expect(ahead.statusCode).toBe(409);
    expect(((await call('GET', `/games/${game.gameId}`)).body as GameBody).version).toBe(2);
  });

  it('dos peticiones simultáneas desde la misma versión: solo una se guarda', async () => {
    const game = await create();
    const [a, b] = await Promise.all([
      append(game.gameId, 0, [{ type: 'start', die: 'green' }]),
      append(game.gameId, 0, [{ type: 'start', die: 'blue' }]),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const saved = (await call('GET', `/games/${game.gameId}`)).body as GameBody;
    expect(saved.version).toBe(1);
  });

  it('Property: repartir las mismas acciones en lotes distintos da la misma partida', async () => {
    const game = await create('prop');
    const { actions, final } = playHonestly(game.seed);
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 5 }), { maxLength: 40 }),
        async (sizes) => {
          const fresh = new MemoryStore();
          const seeded = {
            ...(await store.getGame('prop', game.gameId))!,
            actions: [],
            version: 0,
          };
          await fresh.createGame(seeded);
          let version = 0;
          let i = 0;
          for (let k = 0; i < actions.length; k++) {
            const n = sizes[k % Math.max(1, sizes.length)] ?? 1;
            const res = await handleRequest(
              {
                method: 'POST',
                path: `/games/${game.gameId}/actions`,
                body: JSON.stringify({
                  expectedVersion: version,
                  actions: actions.slice(i, i + n),
                }),
                userId: 'prop',
              },
              fresh,
            );
            expect(res.statusCode).toBe(200);
            i += n;
            version = Math.min(i, actions.length);
          }
          const saved = (await fresh.getGame('prop', game.gameId))!;
          expect(saved.score).toBe(finalScore(final, gameData));
          expect(saved.version).toBe(actions.length);
        },
      ),
      { numRuns: 25 },
    );
  });

  it('valida el payload: JSON roto, sin versión, acciones desconocidas o vacías', async () => {
    const game = await create();
    const broken = await handleRequest(
      { method: 'POST', path: `/games/${game.gameId}/actions`, body: '{oops', userId: 'u1' },
      store,
    );
    expect(broken.statusCode).toBe(400);
    expect((await call('POST', `/games/${game.gameId}/actions`, { actions: [] })).statusCode).toBe(
      400,
    );
    expect((await append(game.gameId, 0, [{ type: 'win' }])).statusCode).toBe(400);
    expect((await append(game.gameId, 0, [])).statusCode).toBe(400);
  });
});

describe('identidad y propiedad', () => {
  it('sin autenticar solo responde /health', async () => {
    const game = await create();
    for (const [method, path] of [
      ['POST', '/games'],
      ['GET', '/games'],
      ['GET', `/games/${game.gameId}`],
      ['POST', `/games/${game.gameId}/actions`],
      ['POST', '/events'],
      ['GET', '/stats'],
    ] as const) {
      expect((await call(method, path, {}, null)).statusCode).toBe(401);
    }
    expect((await call('GET', '/health', undefined, null)).statusCode).toBe(200);
  });

  it('otro usuario no puede leer ni modificar una partida ajena', async () => {
    const game = await create('u1');
    expect((await call('GET', `/games/${game.gameId}`, undefined, 'u2')).statusCode).toBe(404);
    const res = await append(game.gameId, 0, [{ type: 'start', die: 'green' }], 'u2');
    expect(res.statusCode).toBe(404);
    expect(((await call('GET', `/games/${game.gameId}`)).body as GameBody).version).toBe(0);
  });
});

describe('analítica', () => {
  it('POST /events guarda eventos y GET /stats resume eventos y partidas', async () => {
    const res = await call('POST', '/events', {
      sessionId: 's1',
      events: [
        { type: 'session_start', at: 1 },
        { type: 'monster_seen', at: 2, data: { monsterId: 'porkchop' } },
      ],
    });
    expect(res.statusCode).toBe(202);
    const game = await create();
    await append(game.gameId, 0, playHonestly(game.seed).actions);
    const stats = await call('GET', '/stats');
    expect(stats.body).toMatchObject({
      games: 1,
      finished: 1,
      fights: 1,
      sessions: 1,
      events: { session_start: 1, monster_seen: 1 },
    });
  });

  it('rechaza lotes de eventos inválidos', async () => {
    expect((await call('POST', '/events', { sessionId: 's1', events: [] })).statusCode).toBe(400);
  });
});

describe('rutas y CORS', () => {
  it('GET /health y 404', async () => {
    expect((await call('GET', '/health/')).statusCode).toBe(200);
    expect((await call('DELETE', '/games')).statusCode).toBe(404);
  });

  it('solo los orígenes de desarrollo autorizados reciben CORS', () => {
    const allowed = 'http://localhost:5173,https://snac-hunters-v0--*.web.app';
    expect(allowedOrigin('http://localhost:5173', allowed)).toBe('http://localhost:5173');
    expect(allowedOrigin('https://snac-hunters-v0--dev-ab12cd.web.app', allowed)).not.toBeNull();
    expect(allowedOrigin('https://snac-hunters-v0.web.app', allowed)).toBeNull();
    expect(allowedOrigin('https://evil.example', allowed)).toBeNull();
    expect(allowedOrigin('https://snac-hunters-v0--x.web.app.evil.example', allowed)).toBeNull();
    expect(allowedOrigin(undefined, allowed)).toBeNull();
  });
});

describe('identidad sin cuentas (X-Player-Id)', () => {
  it('solo acepta un UUID v4 y lo separa de los sub de Cognito', () => {
    const id = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
    expect(playerIdentity(id)).toBe(`player-${id}`);
    expect(playerIdentity(undefined)).toBeNull();
    expect(playerIdentity('')).toBeNull();
    expect(playerIdentity('admin')).toBeNull();
    expect(playerIdentity(id.toUpperCase())).toBeNull();
    expect(playerIdentity(`${id}#x`)).toBeNull();
    expect(playerIdentity('3f2b8c1e-9a4d-1e6f-8b7a-1c2d3e4f5a6b')).toBeNull();
  });

  it('lee el encabezado sin importar mayúsculas', () => {
    expect(headerOf({ 'X-Player-Id': 'a' }, 'x-player-id')).toBe('a');
    expect(headerOf({ 'x-player-id': 'b' }, 'X-Player-Id')).toBe('b');
    expect(headerOf(null, 'x-player-id')).toBeUndefined();
  });

  it('dos jugadores anónimos no ven las partidas del otro', async () => {
    const a = playerIdentity('11111111-1111-4111-8111-111111111111')!;
    const b = playerIdentity('22222222-2222-4222-8222-222222222222')!;
    const game = await create(a);
    expect((await call('GET', `/games/${game.gameId}`, undefined, b)).statusCode).toBe(404);
    expect((await call('GET', `/games/${game.gameId}`, undefined, a)).statusCode).toBe(200);
  });
});
