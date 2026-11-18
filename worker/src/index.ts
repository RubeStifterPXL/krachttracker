import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { api } from './api';
import { appConfig } from './config';
import type { Env } from './env';
import { mcpHandler } from './mcp/server';
import { handleAuthorize, SCOPES } from './oauth/authorize';

/**
 * De app zelf: /api (cookie-sessie + Origin-controle), /authorize en de PWA-assets.
 * /mcp, /oauth/* en /.well-known/* worden door de OAuthProvider afgehandeld en vallen
 * buiten de Origin-middleware van /api (verkeer tussen servers, beschermd door OAuth).
 */
const appHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const response = await api.fetch(request, env, ctx);
      // API-antwoorden nooit cachen (service worker, proxies).
      const headers = new Headers(response.headers);
      headers.set('cache-control', 'no-store');
      return new Response(response.body, { status: response.status, headers });
    }

    if (url.pathname === '/authorize') return handleAuthorize(request, env);

    return env.ASSETS.fetch(request);
  },
};

/**
 * De OAuth-resource (= /mcp op de eigen origin) moet een vaste absolute URL zijn, en die
 * komt uit config (APP_ORIGIN). Daarom één provider per origin, lui aangemaakt.
 */
const providers = new Map<string, OAuthProvider<Env>>();
function providerFor(env: Env): OAuthProvider<Env> {
  const { origin } = appConfig(env);
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: mcpHandler,
      defaultHandler: appHandler,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/oauth/token',
      // claude.ai registreert zichzelf (DCR).
      clientRegistrationEndpoint: '/oauth/register',
      scopesSupported: [...SCOPES],
      requiredScopes: [...SCOPES],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      // Uniek op localhost (cookies gelden voor alle poorten), zie CLAUDE.md.
      cookiePrefix: '__Host-kt_oauth-',
      accessTokenTTL: 60 * 60,
    });
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  fetch(request, env, ctx): Promise<Response> {
    return providerFor(env).fetch(request, env, ctx);
  },

  async scheduled(_controller, _env, _ctx): Promise<void> {
    // Fase 7: wekelijkse JSON-export naar R2.
  },
} satisfies ExportedHandler<Env>;
