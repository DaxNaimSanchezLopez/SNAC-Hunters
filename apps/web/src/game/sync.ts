// Sincronización de la partida con el servidor (que es la autoridad). La UI aplica cada jugada
// al instante con el mismo engine y aquí se envían las pendientes, en orden y por lotes, con la
// versión que conoce el cliente. No calcula reglas: solo decide qué hacer con la respuesta.
import type { GameAction } from '@snac-hunters/engine';
import { ApiError, NetworkError } from './api';
import type { RemoteGame } from './api';

/** Acciones por petición (el servidor acepta hasta 50). */
export const SYNC_BATCH = 50;

export interface SyncApi {
  append(
    gameId: string,
    expectedVersion: number,
    actions: readonly GameAction[],
  ): Promise<RemoteGame>;
  get(gameId: string): Promise<RemoteGame>;
}

export type SyncOutcome =
  /** Todo lo local quedó guardado. */
  | { readonly kind: 'saved'; readonly game: RemoteGame }
  /** El servidor no aceptó lo local: hay que adoptar su partida (es la verdad). */
  | {
      readonly kind: 'reset';
      readonly game: RemoteGame;
      readonly reason: 'rejected' | 'conflict';
      readonly message: string;
    }
  /** No se pudo hablar con el servidor: las jugadas siguen pendientes y se reintenta después. */
  | { readonly kind: 'offline'; readonly version: number; readonly message: string };

const same = (a: readonly GameAction[], b: readonly GameAction[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Envía `actions[version..]`. Un reintento ya aplicado responde `replayed` y se sigue; si el
 * servidor tiene otra historia (409), rechaza una jugada (422) o la partida no existe, se trae la
 * partida del servidor para adoptarla.
 */
export async function pushPending(
  api: SyncApi,
  gameId: string,
  version: number,
  actions: readonly GameAction[],
): Promise<SyncOutcome> {
  let current = version;
  let last: RemoteGame | null = null;
  try {
    while (current < actions.length) {
      const batch = actions.slice(current, current + SYNC_BATCH);
      const res = await api.append(gameId, current, batch);
      // El servidor ya tenía más jugadas que este dispositivo (otra pestaña u otro equipo)
      if (res.version > actions.length || !same(res.actions, actions.slice(0, res.version))) {
        return { kind: 'reset', game: res, reason: 'conflict', message: 'conflict' };
      }
      current = res.version;
      last = res;
    }
    return { kind: 'saved', game: last ?? (await api.get(gameId)) };
  } catch (e) {
    if (e instanceof ApiError && [404, 409, 422].includes(e.status)) {
      try {
        const game = await api.get(gameId);
        return {
          kind: 'reset',
          game,
          reason: e.status === 422 ? 'rejected' : 'conflict',
          message: e.message,
        };
      } catch (inner) {
        return { kind: 'offline', version: current, message: messageOf(inner) };
      }
    }
    return { kind: 'offline', version: current, message: messageOf(e) };
  }
}

function messageOf(e: unknown): string {
  if (e instanceof NetworkError) return `network: ${e.message}`;
  if (e instanceof ApiError) return `HTTP ${e.status}: ${e.message}`;
  return e instanceof Error ? e.message : String(e);
}

/**
 * Al recuperar una partida: si lo local extiende lo del servidor, se conservan las jugadas locales
 * (se enviarán); si no, manda el servidor.
 */
export function mergeOnResume(
  server: RemoteGame,
  local: { readonly seed: string; readonly actions: readonly GameAction[] } | null,
): { readonly actions: readonly GameAction[]; readonly fromLocal: boolean } {
  if (
    local &&
    local.seed === server.seed &&
    local.actions.length >= server.actions.length &&
    same(local.actions.slice(0, server.actions.length), server.actions)
  ) {
    return { actions: local.actions, fromLocal: local.actions.length > server.actions.length };
  }
  return { actions: server.actions, fromLocal: false };
}
