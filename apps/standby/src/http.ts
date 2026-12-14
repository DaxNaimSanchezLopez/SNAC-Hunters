import { handleRequest } from '@snac-hunters/api/src/app';
import { playerIdentity } from '@snac-hunters/api/src/identity';
import type { Store } from '@snac-hunters/api/src/store';

const allowed = /^\/(health|events|games(?:\/[A-Za-z0-9-]{1,64}(?:\/actions)?)?)$/;
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const maxBody = 1024 * 1024;

export async function serve(request: Request, getStore: () => Store): Promise<Response> {
  const path = new URL(request.url).pathname.slice('/api'.length).replace(/\/+$/, '');
  if (!allowed.test(path)) {
    return Response.json({ error: 'Ruta no disponible' }, { status: 403, headers });
  }
  try {
    const userId = playerIdentity(request.headers.get('x-player-id'));
    if (Number(request.headers.get('content-length')) > maxBody) {
      return Response.json({ error: 'Solicitud demasiado grande' }, { status: 413, headers });
    }
    const body = request.method === 'POST' ? await request.text() : null;
    if (body && Buffer.byteLength(body) > maxBody) {
      return Response.json({ error: 'Solicitud demasiado grande' }, { status: 413, headers });
    }
    const result = await handleRequest({ method: request.method, path, userId, body }, getStore());
    return Response.json(result.body, { status: result.statusCode, headers });
  } catch {
    return Response.json({ error: 'Servicio no disponible' }, { status: 503, headers });
  }
}
