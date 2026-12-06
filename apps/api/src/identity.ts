// Identidad del jugador sin cuentas: el navegador genera un UUID v4 aleatorio, lo guarda y lo manda
// en X-Player-Id. Funciona como una llave al portador (122 bits aleatorios): quien no la conoce no
// puede leer ni escribir esas partidas. El prefijo evita cualquier choque con los "sub" de Cognito.
const PLAYER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function playerIdentity(header: string | undefined | null): string | null {
  return header && PLAYER_ID.test(header) ? `player-${header}` : null;
}

/** Encabezado sin distinguir mayúsculas (API Gateway conserva el formato que mandó el cliente). */
export function headerOf(
  headers: Record<string, string | undefined> | null | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : undefined;
}
