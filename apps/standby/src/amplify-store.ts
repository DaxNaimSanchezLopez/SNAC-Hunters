import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import {
  summarize,
  type EventRecord,
  type GameRecord,
  type GameSummary,
  type Store,
  type StoredGame,
} from '@snac-hunters/api/src/store';

type GameRow = {
  game_id: string;
  player_id: string;
  created_at: string;
  updated_at: string;
  version: number;
  summary: GameSummary;
};
type FullRow = GameRow & { seed: string; actions_json: string };
type EventRow = {
  player_id: string;
  session_id: string;
  event_type: string;
  event_time: number;
  data: EventRecord['data'];
};

function record(row: GameRow): GameRecord {
  return {
    ...row.summary,
    gameId: row.game_id,
    userId: row.player_id,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    version: row.version,
  };
}

function row(game: StoredGame): FullRow {
  const { gameId, userId, createdAt, updatedAt, version, seed, actions, ...summary } = game;
  return {
    game_id: gameId,
    player_id: userId,
    created_at: createdAt,
    updated_at: updatedAt,
    version,
    seed,
    actions_json: JSON.stringify(actions),
    summary,
  };
}

// El API de datos limita el número de filas por respuesta.
async function pages<T>(
  query: (
    start: number,
    end: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: unknown;
  }>,
): Promise<T[]> {
  const rows: T[] = [];
  const size = 100;
  for (;;) {
    const { data, error } = await query(rows.length, rows.length + size - 1);
    if (error) throw error;
    if (!data) throw new Error('Respuesta de datos vacía');
    rows.push(...data);
    if (data.length < size) return rows;
  }
}

const columns = 'player_id,game_id,created_at,updated_at,version,summary';

// Exclusivo del servidor. La identidad anónima limita cada operación de juego.
// En local el SDK reconoce la URL de loopback y no utiliza credenciales de AWS.
export class AmplifyStore implements Store {
  private readonly db;

  constructor(url: string) {
    this.db = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
  }

  async createGame(game: StoredGame): Promise<boolean> {
    const { error } = await this.db.from('games').insert(row(game));
    if (error?.code === '23505' || error?.code === 'WRITE_CONFLICT') return false;
    if (error) throw error;
    return true;
  }

  async getGame(userId: string, gameId: string): Promise<StoredGame | null> {
    const { data, error } = await this.db
      .from('games')
      .select('*')
      .eq('player_id', userId)
      .eq('game_id', gameId)
      .limit(1);
    if (error) throw error;
    const saved: FullRow | undefined = data[0];
    return saved
      ? { ...record(saved), seed: saved.seed, actions: JSON.parse(saved.actions_json) }
      : null;
  }

  async listGames(userId: string): Promise<GameRecord[]> {
    const games = await pages<GameRow>((start, end) =>
      this.db
        .from('games')
        .select(columns)
        .eq('player_id', userId)
        .order('updated_at', { ascending: false })
        .order('game_id')
        .range(start, end),
    );
    return games.map(record);
  }

  async updateGame(game: StoredGame, expectedVersion: number): Promise<boolean> {
    const { version, updated_at, actions_json, summary } = row(game);
    // El filtro de versión y la escritura ocurren en una sola sentencia SQL.
    const { data, error } = await this.db
      .from('games')
      .update({ version, updated_at, actions_json, summary })
      .eq('player_id', game.userId)
      .eq('game_id', game.gameId)
      .eq('version', expectedVersion)
      .select('game_id');
    if (error) throw error;
    return data.length === 1;
  }

  async saveEvents(events: readonly EventRecord[]): Promise<void> {
    if (!events.length) return;
    const { error } = await this.db.from('game_events').insert(
      events.map((e) => ({
        player_id: e.userId,
        session_id: e.sessionId,
        event_type: e.type,
        event_time: e.at,
        data: e.data,
      })),
    );
    if (error) throw error;
  }

  // Solo para herramientas internas. El adaptador HTTP no expone /stats.
  async stats() {
    const games = await pages<GameRow>((start, end) =>
      this.db.from('games').select(columns).order('player_id').order('game_id').range(start, end),
    );
    const events = await pages<EventRow>((start, end) =>
      this.db.from('game_events').select('*').order('id').range(start, end),
    );
    return summarize(
      games.map(record),
      events.map((e) => ({
        userId: e.player_id,
        sessionId: e.session_id,
        type: e.event_type,
        at: e.event_time,
        data: e.data,
      })),
    );
  }
}
