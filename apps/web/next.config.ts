import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Solo en desarrollo, cuando Next reenvía /api a la API (en producción lo hace Caddy y Next no ve esas subidas).
  // Sin esto, Next corta en 10 MB los cuerpos que reenvía y una subida grande (videos de Escenario) queda colgada;
  // y un video grande puede tardar más que los 30 segundos de espera por defecto.
  ...(process.env.NODE_ENV === 'development' && {
    experimental: { middlewareClientMaxBodySize: '520mb', proxyTimeout: 10 * 60_000 },
  }),
  // En producción Caddy enruta /api a la API. En desarrollo lo hace Next.
  async rewrites() {
    if (process.env.NODE_ENV !== 'development') return [];
    return [{ source: '/api/:path*', destination: `${process.env.API_URL ?? 'http://localhost:4000'}/api/:path*` }];
  },
};

export default config;
