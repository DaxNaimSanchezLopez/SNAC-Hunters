// La SPA original se compila con Vite. Next aloja sus archivos y las rutas /api.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

export default {
  adapterPath: require.resolve('@aws-amplifygen3/adapter-nextjs'),
  webpack(config) {
    // El motor usa extensiones ESM .js en los imports de sus fuentes TypeScript.
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
    };
    return config;
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
    ];
  },
};
