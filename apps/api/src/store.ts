// Puerto de persistencia: la lógica HTTP no sabe si guarda en DynamoDB o en memoria.
import type { GameAction, GamePhase, GameResult, Outcome } from '@snac-hunters/engine';

/** Resumen de una partida, calculado por el servidor al re-simularla. */
export interface GameSummary {
  readonly phase: GamePhase;
  readonly score: number;
  readonly bossDefeated: boolean;
  /** victoria, cayó Pieland o abandonada (null = en curso). */
  readonly result: GameResult | null;
  readonly kos: number;
  readonly runs: number;
  readonly fights: number;
  readonly rerolls: number;
  readonly outcomes: Partial<Record<Outcome, number>>;
}

/** Lo que se lista de una partida (sin la secuencia de acciones). */
export interface GameRecord extends GameSummary {
  readonly gameId: string;
  readonly userId: string;
  /** Número de acciones guardadas: sirve de versión para la concurrencia optimista. */
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Partida completa: la semilla la elige el servidor y las acciones son la única verdad. */
export interface StoredGame extends GameRecord {
  readonly seed: string;
  readonly actions: readonly GameAction[];
}

export interface EventRecord {
  readonly sessionId: string;
  readonly userId: string;
  readonly type: string;
  readonly at: number;
  readonly data: Record<string, unknown>;
}

export interface Stats {
  readonly games: number;
  readonly finished: number;
  readonly avgScore: number;
  readonly fights: number;
  readonly outcomes: Record<string, number>;
  readonly sessions: number;
  readonly events: Record<string, number>;
  readonly avgRerolls: number;
}

export interface Store {
  /** Crea la partida; false si ya existía ese id para ese usuario. */
  createGame(game: StoredGame): Promise<boolean>;
  getGame(userId: string, gameId: string): Promise<StoredGame | null>;
  /** Partidas del usuario, la más reciente primero. */
  listGames(userId: string): Promise<GameRecord[]>;
  /**
   * Guarda la partida solo si nadie la cambió desde `expectedVersion` (concurrencia optimista).
   * false = conflicto: otra petición guardó antes.
   */
  updateGame(game: StoredGame, expectedVersion: number): Promise<boolean>;
  saveEvents(events: readonly EventRecord[]): Promise<void>;
  stats(): Promise<Stats>;
}

/** Quita la secuencia de acciones (y la semilla) para listar. */
export function toRecord(game: StoredGame): GameRecord {
  const { seed: _seed, actions: _actions, ...record } = game;
  void _seed;
  void _actions;
  return record;
}

export function summarize(games: readonly GameRecord[], events: readonly EventRecord[]): Stats {
  const outcomes: Record<string, number> = {};
  for (const g of games) {
    for (const [o, n] of Object.entries(g.outcomes)) outcomes[o] = (outcomes[o] ?? 0) + (n ?? 0);
  }
  const byType: Record<string, number> = {};
  for (const e of events) byType[e.type] = (byType[e.type] ?? 0) + 1;
  const fights = games.reduce((a, g) => a + g.fights, 0);
  return {
    games: games.length,
    finished: games.filter((g) => g.phase === 'over').length,
    avgScore: games.length ? games.reduce((a, g) => a + g.score, 0) / games.length : 0,
    fights,
    outcomes,
    sessions: new Set(events.map((e) => e.sessionId)).size,
    events: byType,
    avgRerolls: fights ? games.reduce((a, g) => a + g.rerolls, 0) / fights : 0,
  };
}

/** Implementación en memoria para desarrollo local y tests de integración. */
export class MemoryStore implements Store {
  readonly games = new Map<string, StoredGame>();
  readonly events: EventRecord[] = [];

  private key(userId: string, gameId: string): string {
    return `${userId}#${gameId}`;
  }

  async createGame(game: StoredGame): Promise<boolean> {
    const key = this.key(game.userId, game.gameId);
    if (this.games.has(key)) return false;
    this.games.set(key, game);
    return true;
  }

  async getGame(userId: string, gameId: string): Promise<StoredGame | null> {
    return this.games.get(this.key(userId, gameId)) ?? null;
  }

  async listGames(userId: string): Promise<GameRecord[]> {
    return [...this.games.values()]
      .filter((g) => g.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(toRecord);
  }

  async updateGame(game: StoredGame, expectedVersion: number): Promise<boolean> {
    const key = this.key(game.userId, game.gameId);
    const current = this.games.get(key);
    if (!current || current.version !== expectedVersion) return false;
    this.games.set(key, game);
    return true;
  }

  async saveEvents(events: readonly EventRecord[]): Promise<void> {
    this.events.push(...events);
  }

  async stats(): Promise<Stats> {
    return summarize([...this.games.values()].map(toRecord), this.events);
  }
}
