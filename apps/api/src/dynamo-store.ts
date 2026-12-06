// Adaptador DynamoDB (single-table):
//   partidas  pk = GAME#<userId>    sk = <gameId>   (las acciones van como JSON en `actionsJson`)
//   eventos   pk = EVENT#<session>  sk = <at>#<n>
// La clave incluye al dueño: un usuario nunca puede leer ni escribir la partida de otro.
import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';
import type { GameAction } from '@snac-hunters/engine';
import { summarize, toRecord } from './store.js';
import type { EventRecord, GameRecord, Stats, Store, StoredGame } from './store.js';

type Item = Record<string, unknown>;

function toItem(game: StoredGame): Item {
  const { actions, ...rest } = game;
  return {
    pk: `GAME#${game.userId}`,
    sk: game.gameId,
    kind: 'game',
    ...rest,
    actionsJson: JSON.stringify(actions),
  };
}

function fromItem(item: Item): StoredGame {
  const { pk: _pk, sk: _sk, kind: _kind, actionsJson, ...rest } = item;
  void _pk;
  void _sk;
  void _kind;
  return {
    ...(rest as Omit<StoredGame, 'actions'>),
    actions: JSON.parse(String(actionsJson ?? '[]')) as GameAction[],
  };
}

export class DynamoStore implements Store {
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tableName: string,
    client = new DynamoDBClient({}),
  ) {
    this.doc = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async createGame(game: StoredGame): Promise<boolean> {
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.tableName,
          Item: toItem(game),
          ConditionExpression: 'attribute_not_exists(pk)',
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }

  async getGame(userId: string, gameId: string): Promise<StoredGame | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `GAME#${userId}`, sk: gameId },
        ConsistentRead: true,
      }),
    );
    return res.Item ? fromItem(res.Item) : null;
  }

  async listGames(userId: string): Promise<GameRecord[]> {
    const games: GameRecord[] = [];
    let cursor: Item | undefined;
    do {
      const page = await this.doc.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: 'pk = :pk',
          ExpressionAttributeValues: { ':pk': `GAME#${userId}` },
          ExclusiveStartKey: cursor,
        }),
      );
      for (const item of page.Items ?? []) games.push(toRecord(fromItem(item)));
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return games.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Concurrencia optimista: solo escribe si la versión guardada sigue siendo la esperada. */
  async updateGame(game: StoredGame, expectedVersion: number): Promise<boolean> {
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.tableName,
          Item: toItem(game),
          ConditionExpression: 'attribute_exists(pk) AND version = :expected',
          ExpressionAttributeValues: { ':expected': expectedVersion },
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }

  async saveEvents(events: readonly EventRecord[]): Promise<void> {
    // BatchWrite acepta máximo 25 elementos por llamada
    for (let i = 0; i < events.length; i += 25) {
      const chunk = events.slice(i, i + 25);
      await this.doc.send(
        new BatchWriteCommand({
          RequestItems: {
            [this.tableName]: chunk.map((e, j) => ({
              PutRequest: {
                Item: { pk: `EVENT#${e.sessionId}`, sk: `${e.at}#${i + j}`, kind: 'event', ...e },
              },
            })),
          },
        }),
      );
    }
  }

  // Scan basta para el volumen de desarrollo; en producción: Firehose -> S3 -> Athena
  async stats(): Promise<Stats> {
    const games: GameRecord[] = [];
    const events: EventRecord[] = [];
    let cursor: Item | undefined;
    do {
      const page = await this.doc.send(
        new ScanCommand({ TableName: this.tableName, ExclusiveStartKey: cursor }),
      );
      for (const item of page.Items ?? []) {
        if (item.kind === 'game') games.push(toRecord(fromItem(item)));
        else if (item.kind === 'event') events.push(item as EventRecord);
      }
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return summarize(games, events);
  }
}
