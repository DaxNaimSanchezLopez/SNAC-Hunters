// Cliente HTTP de la API (API Gateway + Lambda en AWS, o el servidor local en desarrollo).
// Regla de oro 2: el cliente solo manda las acciones del jugador; el servidor las valida con el
// engine, guarda la partida y calcula el puntaje.
import type { GameAction, GamePhase } from '@snac-hunters/engine';
import { API_URL } from './config';
import { anonymousMode, devUser, getIdToken, playerId } from './auth';

/** Partida tal como la guarda el servidor. */
export interface RemoteGame {
  readonly gameId: string;
  readonly seed: string;
  readonly version: number;
  readonly actions: readonly GameAction[];
  readonly phase: GamePhase;
  readonly score: number;
  readonly updatedAt: string;
  /** true = la petición ya se había aplicado (reintento). */
  readonly replayed?: boolean;
}

export type RemoteGameSummary = Omit<RemoteGame, 'actions' | 'seed'>;

/** La API respondió con un error (no es un problema de red). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: { error?: string; version?: number; index?: number },
  ) {
    super(body.error ?? `HTTP ${status}`);
    this.name = 'ApiError';
  }
}

/** No hubo respuesta: sin conexión, CORS o la API caída. Nunca se oculta con un mock. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'NetworkError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getIdToken();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: token } : {}),
        ...(anonymousMode ? { 'X-Player-Id': playerId() } : {}),
        ...(devUser && !token && !anonymousMode ? { 'X-Dev-User': devUser } : {}),
        ...init.headers,
      },
    });
  } catch (e) {
    throw new NetworkError(e);
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, body as ApiError['body']);
  return body;
}

export function createRemoteGame(): Promise<RemoteGame> {
  return request('/games', { method: 'POST', body: '{}' });
}

export function getRemoteGame(gameId: string): Promise<RemoteGame> {
  return request(`/games/${encodeURIComponent(gameId)}`);
}

export async function listRemoteGames(): Promise<RemoteGameSummary[]> {
  return (await request<{ games: RemoteGameSummary[] }>('/games')).games;
}

export function appendRemoteActions(
  gameId: string,
  expectedVersion: number,
  actions: readonly GameAction[],
): Promise<RemoteGame> {
  return request(`/games/${encodeURIComponent(gameId)}/actions`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, actions }),
  });
}

export async function sendEvents(sessionId: string, events: readonly unknown[]): Promise<boolean> {
  try {
    await request('/events', { method: 'POST', body: JSON.stringify({ sessionId, events }) });
    return true;
  } catch {
    return false;
  }
}

export function fetchServerStats(): Promise<unknown> {
  return request('/stats');
}
