// Integración del store en modo remoto (sin cuentas): una partida recién creada debe mandar al
// servidor cada jugada. Regresión: tras un syncNow() sin pendientes (al crear la partida) el
// candado de sincronización quedaba ocupado para siempre y no se enviaba nada hasta recargar.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { GameAction } from '@snac-hunters/engine';
import type { RemoteGame } from '../game/api';

const server = vi.hoisted(() => ({
  games: new Map<string, { seed: string; actions: GameAction[] }>(),
  appends: [] as { gameId: string; expectedVersion: number; actions: GameAction[] }[],
  next: 0,
}));

vi.mock('../game/auth', () => ({
  authEnabled: false,
  anonymousMode: true,
  remoteMode: true,
  devUser: null,
  playerId: () => '11111111-1111-4111-8111-111111111111',
  currentAccount: async () => '11111111-1111-4111-8111-111111111111',
  getIdToken: async () => null,
  logOut: async () => undefined,
}));

vi.mock('../game/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../game/api')>();
  const view = (gameId: string): RemoteGame => {
    const g = server.games.get(gameId)!;
    return {
      gameId,
      seed: g.seed,
      version: g.actions.length,
      actions: [...g.actions],
      phase: 'setup',
      score: 0,
      updatedAt: new Date().toISOString(),
    };
  };
  return {
    ...real,
    createRemoteGame: async () => {
      const gameId = `g${++server.next}`;
      server.games.set(gameId, { seed: `seed-${gameId}`, actions: [] });
      return view(gameId);
    },
    getRemoteGame: async (gameId: string) => {
      if (!server.games.has(gameId)) throw new real.ApiError(404, { error: 'no' });
      return view(gameId);
    },
    listRemoteGames: async () => [...server.games.keys()].map((id) => view(id)),
    appendRemoteActions: async (
      gameId: string,
      expectedVersion: number,
      actions: readonly GameAction[],
    ) => {
      server.appends.push({ gameId, expectedVersion, actions: [...actions] });
      const g = server.games.get(gameId)!;
      if (expectedVersion !== g.actions.length) throw new real.ApiError(409, { error: 'conflict' });
      g.actions.push(...actions);
      return view(gameId);
    },
    sendEvents: async () => true,
    fetchServerStats: async () => ({}),
  };
});

const { useGame } = await import('../game/store');

/** Espera a que terminen las promesas pendientes del store (red simulada). */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  server.games.clear();
  server.appends.length = 0;
  useGame.setState({
    screen: 'home',
    saved: null,
    game: null,
    history: [],
    topScores: [],
    account: '11111111-1111-4111-8111-111111111111',
    accountReady: true,
    creating: false,
  });
});

describe('sincronización de una partida nueva (modo remoto)', () => {
  it('envía cada jugada al servidor sin necesidad de recargar', async () => {
    useGame.getState().newGame(false);
    await settle();
    const remoteId = useGame.getState().saved?.remoteId;
    expect(remoteId).toBeDefined();

    useGame.getState().act({ type: 'start', die: 'green' });
    await settle();
    useGame.getState().act({ type: 'follow', node: 'c0n0' });
    await settle();

    expect(server.games.get(remoteId!)!.actions.map((a) => a.type)).toEqual(['start', 'follow']);
    expect(useGame.getState().saved?.synced).toBe(2);
    expect(useGame.getState().server.state).toBe('ok');
  });

  it('sigue sincronizando después de un reintento sin pendientes', async () => {
    useGame.getState().newGame(false);
    await settle();
    useGame.getState().retrySync();
    useGame.getState().retrySync();
    await settle();

    useGame.getState().act({ type: 'start', die: 'blue' });
    await settle();

    expect(server.appends).toHaveLength(1);
    expect(useGame.getState().saved?.synced).toBe(1);
  });
});
