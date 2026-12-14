import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '@snac-hunters/api/src/store';
import { serve } from './http';

const store = new MemoryStore();
const player = randomUUID();
const call = (path: string, id: string = player, data?: unknown) =>
  serve(
    new Request('http://localhost/api' + path, {
      headers: { 'X-Player-Id': id },
      method: data ? 'POST' : 'GET',
      body: JSON.stringify(data),
    }),
    () => store,
  );

describe('Rutas del respaldo', () => {
  it('mantiene pública la comprobación de salud y exige un UUID v4 para las partidas', async () => {
    expect((await call('/health', '')).status).toBe(200);
    expect((await call('/games', '')).status).toBe(401);
    expect((await call('/games', 'admin')).status).toBe(401);
  });

  it('bloquea las estadísticas aun con un jugador válido', async () => {
    for (const path of ['/stats', '/stats/', '/stats?all=true', '/%73tats']) {
      expect((await call(path)).status).toBe(403);
    }
  });

  it('aísla jugadores y evita la caché compartida', async () => {
    const response = await call('/games', player, {});
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const { gameId } = await response.json();
    expect((await call('/games/' + gameId)).status).toBe(200);
    expect((await call('/games/' + gameId, randomUUID())).status).toBe(404);
  });

  it('no devuelve datos internos ni cambia de almacén si falla el backend', async () => {
    const response = await serve(new Request('http://localhost/api/games'), () => {
      throw new Error('internal details');
    });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('internal details');
  });
});
