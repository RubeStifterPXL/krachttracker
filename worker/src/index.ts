import { api } from './api';
import type { Env } from './env';

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const response = await api.fetch(request, env, ctx);
      // API-antwoorden nooit cachen (service worker, proxies).
      const headers = new Headers(response.headers);
      headers.set('cache-control', 'no-store');
      return new Response(response.body, { status: response.status, headers });
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller, _env, _ctx): Promise<void> {
    // Fase 7: wekelijkse JSON-export naar R2.
  },
} satisfies ExportedHandler<Env>;
