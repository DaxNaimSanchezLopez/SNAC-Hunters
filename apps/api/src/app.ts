// Router HTTP independiente de AWS: lo usan la Lambda, el servidor local y los tests.
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import {
  applyGameAction,
  CombatError,
  finalScore,
  newGame,
  replayGame,
} from '@snac-hunters/engine';
import type { GameAction, GameState } from '@snac-hunters/engine';
import { gameData, monsters } from './game.js';
import type { GameSummary, Store, StoredGame } from './store.js';

export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly body: string | null;
  /** El "sub" del JWT de Cognito (lo valida el authorizer); null = sin autenticar. */
  readonly userId: string | null;
}

export interface ApiResponse {
  readonly statusCode: number;
  readonly body: unknown;
}

const SymbolSchema = z.enum(['Horn', 'Wing', 'Claw', 'Tail']);
const QuestCostSchema = z.enum(['Horn', 'Wing', 'Claw', 'Tail', 'heart']);
const Id = z.string().max(64);
const DieId = z.string().max(8);
const Index = z.number().int();

const CombatActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reroll'), dieIds: z.array(DieId).max(60) }),
  z.object({ type: z.literal('assign'), dieId: DieId, slot: Index }),
  z.object({ type: z.literal('unassign'), slot: Index }),
  z.object({ type: z.literal('trophy'), index: Index, slot: Index }),
  z.object({
    type: z.literal('ability'),
    abilityId: z.string().max(64),
    dieIds: z.array(DieId).max(3),
    trophies: z.array(Index).max(3).optional(),
    trophy: SymbolSchema.optional(),
  }),
  z.object({ type: z.literal('undo'), abilityId: z.string().max(64) }),
  z.object({ type: z.literal('block'), dieId: DieId, damageId: DieId }),
  z.object({ type: z.literal('unblock'), damageId: DieId }),
  z.object({ type: z.literal('heal'), dieId: DieId }),
  z.object({
    type: z.literal('resolve'),
    trophy: SymbolSchema.optional(),
    damage: z.number().int().min(0).max(6).optional(),
  }),
]);

const GameActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    die: z.enum(['orange', 'blue', 'purple', 'green']),
    guided: z.boolean().optional(),
    quest: Id.optional(),
  }),
  z.object({ type: z.literal('rest') }),
  // Espacios del pueblo del juego de mesa (feedback 2026-11-11)
  z.object({ type: z.literal('scavenge') }),
  z.object({
    type: z.literal('alchemist'),
    picks: z.array(z.enum(['hp', 'trophy', 'slot'])).length(2),
  }),
  z.object({ type: z.literal('training'), item: Id.optional() }),
  z.object({ type: z.literal('forge'), die: z.enum(['orange', 'blue', 'purple', 'green']) }),
  z.object({ type: z.literal('quest'), id: Id, pay: QuestCostSchema.optional() }),
  z.object({ type: z.literal('recharge'), target: Id }),
  z.object({
    type: z.literal('pick'),
    abilityId: z.string().max(64),
    replace: z.string().max(64).optional(),
  }),
  z.object({ type: z.literal('leave') }),
  z.object({ type: z.literal('follow'), node: Id }),
  z.object({ type: z.literal('combat'), action: CombatActionSchema }),
  z.object({ type: z.literal('keep'), discard: Index.nullable() }),
  z.object({ type: z.literal('continue') }),
  z.object({ type: z.literal('return') }),
  z.object({ type: z.literal('finish') }),
]);

// El cliente solo envía seed + acciones de la partida; el resultado lo calcula el servidor.
/** Acciones por petición y largo máximo de una partida (cabe holgada en un ítem de DynamoDB). */
const MAX_BATCH = 50;
const MAX_ACTIONS = 5000;

/** Acciones nuevas para una partida guardada, basadas en la versión que conoce el cliente. */
const ActionsSchema = z.object({
  expectedVersion: z.number().int().min(0),
  actions: z.array(GameActionSchema).min(1).max(MAX_BATCH),
});

const EventsSchema = z.object({
  sessionId: z.string().min(1).max(64),
  events: z
    .array(
      z.object({
        type: z.string().min(1).max(40),
        at: z.number().int().nonnegative(),
        data: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .min(1)
    .max(100),
});

function parseJson(body: string | null): unknown {
  if (!body) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** Resumen de la partida: lo calcula siempre el servidor con el engine. */
function summaryOf(state: GameState): GameSummary {
  return {
    phase: state.phase,
    score: finalScore(state, gameData),
    bossDefeated: state.bossDefeated,
    result: state.result,
    kos: state.kos,
    runs: state.runs,
    fights: state.fights,
    rerolls: state.rerolls,
    outcomes: state.outcomes,
  };
}

/** Lo que recibe el cliente de una partida: semilla + acciones (para reconstruirla) y resumen. */
function gameBody(game: StoredGame) {
  return { ...game, actions: [...game.actions] };
}

/**
 * POST /games — crea una partida. La semilla la elige el servidor (el cliente no puede buscar
 * una semilla favorable); el cliente la usa para reconstruir el estado con el mismo engine.
 */
async function createGame(userId: string, store: Store): Promise<ApiResponse> {
  const now = new Date().toISOString();
  const seed = randomUUID();
  const game: StoredGame = {
    gameId: randomUUID(),
    userId,
    seed,
    actions: [],
    version: 0,
    createdAt: now,
    updatedAt: now,
    ...summaryOf(newGame(gameData, seed)),
  };
  if (!(await store.createGame(game))) {
    return { statusCode: 409, body: { error: 'La partida ya existe' } };
  }
  return { statusCode: 201, body: gameBody(game) };
}

/** JSON estable de una acción ya validada por Zod (mismo orden de claves). */
const same = (a: readonly GameAction[], b: readonly GameAction[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * POST /games/{id}/actions — el servidor es la autoridad: re-simula semilla + acciones guardadas
 * con el engine, aplica las nuevas y guarda solo si todas son válidas.
 * - Reintento de una petición ya aplicada (mismas acciones desde la misma versión): 200 sin
 *   aplicarlas otra vez.
 * - Petición basada en una versión vieja con otras acciones: 409 con la versión actual.
 * - Acción ilegal: 422 y la partida no cambia.
 */
async function appendActions(
  userId: string,
  gameId: string,
  body: string | null,
  store: Store,
): Promise<ApiResponse> {
  const parsed = ActionsSchema.safeParse(parseJson(body));
  if (!parsed.success) {
    return { statusCode: 400, body: { error: 'Payload inválido', issues: parsed.error.issues } };
  }
  const { expectedVersion, actions } = parsed.data as {
    expectedVersion: number;
    actions: GameAction[];
  };
  const game = await store.getGame(userId, gameId);
  if (!game) return { statusCode: 404, body: { error: 'Partida no encontrada' } };

  if (expectedVersion !== game.version) {
    const applied = game.actions.slice(expectedVersion, expectedVersion + actions.length);
    if (expectedVersion < game.version && same(applied, actions)) {
      return { statusCode: 200, body: { ...gameBody(game), replayed: true } };
    }
    return {
      statusCode: 409,
      body: { error: 'La partida cambió: recárgala', version: game.version },
    };
  }
  if (game.actions.length + actions.length > MAX_ACTIONS) {
    return { statusCode: 413, body: { error: 'La partida es demasiado larga' } };
  }

  let state: GameState;
  try {
    state = replayGame(gameData, game.seed, game.actions);
  } catch (e) {
    console.error('Partida guardada inválida', gameId, e);
    return { statusCode: 500, body: { error: 'La partida guardada ya no es válida' } };
  }
  for (const [index, action] of actions.entries()) {
    try {
      state = applyGameAction(state, action, gameData);
    } catch (e) {
      if (e instanceof CombatError) {
        return {
          statusCode: 422,
          body: { error: e.message, index, version: game.version },
        };
      }
      throw e;
    }
  }

  const next: StoredGame = {
    ...game,
    ...summaryOf(state),
    actions: [...game.actions, ...actions],
    version: game.version + actions.length,
    updatedAt: new Date().toISOString(),
  };
  if (!(await store.updateGame(next, expectedVersion))) {
    const current = await store.getGame(userId, gameId);
    return {
      statusCode: 409,
      body: { error: 'La partida cambió: recárgala', version: current?.version ?? null },
    };
  }
  return { statusCode: 200, body: gameBody(next) };
}

const GAME_PATH = /^\/games\/([A-Za-z0-9-]{1,64})$/;
const ACTIONS_PATH = /^\/games\/([A-Za-z0-9-]{1,64})\/actions$/;

export async function handleRequest(req: ApiRequest, store: Store): Promise<ApiResponse> {
  const path = req.path.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  if (method === 'GET' && path === '/health') {
    return { statusCode: 200, body: { ok: true, monsters: monsters.length } };
  }

  // Todo lo demás exige identidad (en AWS la valida el authorizer de Cognito)
  const { userId } = req;
  if (!userId) return { statusCode: 401, body: { error: 'Inicia sesión' } };

  if (path === '/games' && method === 'POST') return createGame(userId, store);
  if (path === '/games' && method === 'GET') {
    return { statusCode: 200, body: { games: await store.listGames(userId) } };
  }

  const one = GAME_PATH.exec(path);
  if (one && method === 'GET') {
    // La clave incluye al dueño: la partida de otro usuario simplemente no existe para ti
    const game = await store.getGame(userId, one[1] as string);
    return game
      ? { statusCode: 200, body: gameBody(game) }
      : { statusCode: 404, body: { error: 'Partida no encontrada' } };
  }

  const actions = ACTIONS_PATH.exec(path);
  if (actions && method === 'POST') {
    return appendActions(userId, actions[1] as string, req.body, store);
  }

  if (path === '/events' && method === 'POST') {
    const parsed = EventsSchema.safeParse(parseJson(req.body));
    if (!parsed.success) return { statusCode: 400, body: { error: 'Payload inválido' } };
    const { sessionId, events } = parsed.data;
    await store.saveEvents(events.map((e) => ({ ...e, sessionId, userId })));
    return { statusCode: 202, body: { accepted: events.length } };
  }

  if (path === '/stats' && method === 'GET') {
    return { statusCode: 200, body: await store.stats() };
  }

  return { statusCode: 404, body: { error: `Ruta no encontrada: ${method} ${path}` } };
}
