import { CORE_VERSION } from '@fit/core';
import type { Env } from './env';

function json(data: unknown, init?: ResponseInit): Response {
  return Response.json(data, {
    ...init,
    headers: { 'cache-control': 'no-store', ...init?.headers },
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return json({ ok: true, core: CORE_VERSION });
    }

    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'not_found' }, { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller, _env, _ctx): Promise<void> {
    // Fase 7: wekelijkse JSON-export naar R2.
  },
} satisfies ExportedHandler<Env>;
