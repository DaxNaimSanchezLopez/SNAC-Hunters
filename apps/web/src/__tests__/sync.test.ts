// Sincronización con el servidor: lotes en orden, reintentos, conflictos, rechazos y sin red.
import { describe, expect, it } from 'vitest';
import type { GameAction } from '@snac-hunters/engine';
import { ApiError, NetworkError } from '../game/api';
import type { RemoteGame } from '../game/api';
import { mergeOnResume, pushPending, SYNC_BATCH } from '../game/sync';
import type { SyncApi } from '../game/sync';

const A = (n: number): GameAction[] =>
  Array.from({ length: n }, (_, i) => ({ type: 'follow', node: `n${i}` }) as GameAction);

function remote(actions: readonly GameAction[]): RemoteGame {
  return {
    gameId: 'g1',
    seed: 's',
    version: actions.length,
    actions,
    phase: 'trail',
    score: 0,
    updatedAt: '',
  };
}

/** Servidor falso con la misma regla de versiones que la API real. */
function fakeServer(initial: readonly GameAction[] = []) {
  let stored = [...initial];
  const calls: number[] = [];
  const api: SyncApi = {
    async append(_id, expected, actions) {
      calls.push(actions.length);
      if (expected !== stored.length) {
        const applied = stored.slice(expected, expected + actions.length);
        if (expected < stored.length && JSON.stringify(applied) === JSON.stringify(actions)) {
          return { ...remote(stored), replayed: true };
        }
        throw new ApiError(409, { error: 'conflict', version: stored.length });
      }
      stored = [...stored, ...actions];
      return remote(stored);
    },
    async get() {
      return remote(stored);
    },
  };
  return { api, calls, stored: () => stored };
}

describe('pushPending', () => {
  it('envía lo pendiente en orden y por lotes', async () => {
    const server = fakeServer();
    const out = await pushPending(server.api, 'g1', 0, A(SYNC_BATCH + 5));
    expect(out).toMatchObject({ kind: 'saved', game: { version: SYNC_BATCH + 5 } });
    expect(server.calls).toEqual([SYNC_BATCH, 5]);
  });

  it('un reintento ya aplicado no duplica jugadas', async () => {
    const server = fakeServer(A(3));
    // El cliente no se enteró de que el lote 0..3 sí se guardó
    const out = await pushPending(server.api, 'g1', 0, A(3));
    expect(out.kind).toBe('saved');
    expect(server.stored()).toHaveLength(3);
  });

  it('si el servidor tiene otra historia, se adopta la del servidor', async () => {
    const other: GameAction[] = [{ type: 'start', die: 'blue' }];
    const server = fakeServer(other);
    const out = await pushPending(server.api, 'g1', 0, [{ type: 'start', die: 'green' }]);
    expect(out).toMatchObject({ kind: 'reset', reason: 'conflict', game: { actions: other } });
  });

  it('una jugada rechazada (422) devuelve la partida válida del servidor', async () => {
    const api: SyncApi = {
      append: async () => {
        throw new ApiError(422, { error: 'ilegal', version: 2 });
      },
      get: async () => remote(A(2)),
    };
    const out = await pushPending(api, 'g1', 2, A(3));
    expect(out).toMatchObject({ kind: 'reset', reason: 'rejected', game: { version: 2 } });
  });

  it('sin red: avisa y conserva lo pendiente desde lo último que se guardó', async () => {
    let n = 0;
    const server = fakeServer();
    const api: SyncApi = {
      append: async (id, v, actions) => {
        if (n++ > 0) throw new NetworkError(new TypeError('Failed to fetch'));
        return server.api.append(id, v, actions);
      },
      get: server.api.get,
    };
    const out = await pushPending(api, 'g1', 0, A(SYNC_BATCH + 1));
    expect(out).toMatchObject({ kind: 'offline', version: SYNC_BATCH });
    expect(out.kind === 'offline' && out.message).toMatch(/network/);
  });

  it('un 401 o 500 tampoco se oculta: queda como error visible', async () => {
    const api: SyncApi = {
      append: async () => {
        throw new ApiError(401, { error: 'Unauthorized' });
      },
      get: async () => remote([]),
    };
    expect(await pushPending(api, 'g1', 0, A(1))).toMatchObject({
      kind: 'offline',
      message: 'HTTP 401: Unauthorized',
    });
  });
});

describe('mergeOnResume', () => {
  it('conserva jugadas locales que extienden las del servidor', () => {
    expect(mergeOnResume(remote(A(2)), { seed: 's', actions: A(4) })).toEqual({
      actions: A(4),
      fromLocal: true,
    });
  });

  it('manda el servidor si lo local es de otra semilla o diverge', () => {
    expect(mergeOnResume(remote(A(2)), { seed: 'otra', actions: A(4) }).fromLocal).toBe(false);
    const diverge = [{ type: 'start', die: 'blue' }] as GameAction[];
    expect(mergeOnResume(remote(A(2)), { seed: 's', actions: diverge }).actions).toEqual(A(2));
    expect(mergeOnResume(remote(A(2)), null).actions).toEqual(A(2));
  });
});
