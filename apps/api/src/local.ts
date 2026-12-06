// Servidor local: ejecuta exactamente el mismo router que la Lambda, con almacenamiento en memoria.
// Uso: pnpm --filter @snac-hunters/api dev  ->  http://localhost:3001
// Sin Cognito: el usuario sale de X-Player-Id (como en AWS sin cuentas) o de X-Dev-User (por defecto
// "local-dev"). X-Dev-User es solo para desarrollo local; la Lambda nunca lo lee.
import { createServer } from 'node:http';
import { handleRequest } from './app.js';
import { corsHeaders } from './cors.js';
import { playerIdentity } from './identity.js';
import { MemoryStore } from './store.js';

const PORT = Number(process.env.PORT ?? 3001);
const store = new MemoryStore();

createServer((req, res) => {
  const cors = {
    ...corsHeaders(req.headers.origin ?? '*'),
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Player-Id,X-Dev-User',
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors).end();
    return;
  }
  let body = '';
  req.on('data', (chunk: Buffer) => (body += chunk.toString()));
  req.on('end', () => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const devUser = req.headers['x-dev-user'];
    const player = playerIdentity(req.headers['x-player-id'] as string | undefined);
    const userId = player ?? (typeof devUser === 'string' && devUser ? devUser : 'local-dev');
    handleRequest({ method: req.method ?? 'GET', path, body: body || null, userId }, store)
      .then((r) => {
        console.log(`${req.method} ${path} -> ${r.statusCode}`);
        res
          .writeHead(r.statusCode, { ...cors, 'Content-Type': 'application/json' })
          .end(JSON.stringify(r.body));
      })
      .catch((e: unknown) => {
        console.error(e);
        res.writeHead(500, cors).end(JSON.stringify({ error: 'Error interno' }));
      });
  });
}).listen(PORT, () =>
  console.log(`API local (mismo handler que Lambda) en http://localhost:${PORT}`),
);
