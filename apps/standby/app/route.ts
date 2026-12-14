import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Amplify separa los archivos estáticos del servidor. Incluir la entrada de
// Vite al compilar evita depender de public/ dentro del proceso de cómputo.
export const dynamic = 'force-static';

export async function GET() {
  const html = await readFile(join(process.cwd(), 'dist', 'index.html'), 'utf8');
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
}
