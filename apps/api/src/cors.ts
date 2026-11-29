// CORS: solo los orígenes de desarrollo autorizados reciben permiso del navegador.
// ALLOWED_ORIGINS = lista separada por comas; cada entrada es un origen exacto o un patrón con
// "*" (por ejemplo, los canales de vista previa de Firebase: https://snac-hunters-v0--*.web.app).

function toPattern(entry: string): RegExp {
  const escaped = entry
    .trim()
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[a-z0-9-]+');
  return new RegExp(`^${escaped}$`);
}

export function allowedOrigin(origin: string | undefined, allowed: string): string | null {
  if (!origin) return null;
  const patterns = allowed
    .split(',')
    .filter((e) => e.trim())
    .map(toPattern);
  return patterns.some((p) => p.test(origin)) ? origin : null;
}

export function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Player-Id',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    Vary: 'Origin',
  };
}
