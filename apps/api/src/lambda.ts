// RF-02.4: Entry point de AWS Lambda detrás de API Gateway REST (proxy integration).
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { handleRequest } from './app.js';
import { allowedOrigin, corsHeaders } from './cors.js';
import { DynamoStore } from './dynamo-store.js';
import { headerOf, playerIdentity } from './identity.js';

const store = new DynamoStore(process.env.TABLE_NAME ?? '');
const ALLOWED = process.env.ALLOWED_ORIGINS ?? '';
/** "anonymous": sin cuentas, el jugador se identifica con X-Player-Id. "cognito": JWT obligatorio. */
const ANONYMOUS = process.env.AUTH_MODE === 'anonymous';

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const headers = {
    ...corsHeaders(allowedOrigin(headerOf(event.headers, 'origin'), ALLOWED)),
    'Content-Type': 'application/json',
  };
  // Preflight del navegador: lo responde la Lambda para poder aceptar patrones de origen
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  // Con Cognito, el authorizer ya validó el JWT y su "sub" identifica al dueño de las partidas.
  // Sin cuentas, la identidad es el UUID del jugador. Sin ninguna de las dos no hay identidad:
  // nunca se usa un usuario por defecto (solo /health es pública).
  const claims = event.requestContext.authorizer?.claims as Record<string, string> | undefined;
  const userId =
    claims?.sub ?? (ANONYMOUS ? playerIdentity(headerOf(event.headers, 'x-player-id')) : null);
  try {
    const res = await handleRequest(
      { method: event.httpMethod, path: event.path, body: event.body, userId },
      store,
    );
    return { statusCode: res.statusCode, headers, body: JSON.stringify(res.body) };
  } catch (e) {
    console.error(e);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Error interno' }) };
  }
}
