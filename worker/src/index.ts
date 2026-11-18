import { OAuthProvider, type OAuthProviderOptions } from '@cloudflare/workers-oauth-provider';
import { api } from './api';
import { appConfig } from './config';
import type { Env } from './env';
import { mcpHandler } from './mcp/server';
import { handleAuthorize, SCOPES } from './oauth/authorize';
import { isAllowedRedirect } from './oauth/redirects';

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
export function providerOptions(env: Env): OAuthProviderOptions<Env> {
  const { origin } = appConfig(env);
  return {
    apiRoute: '/mcp',
    apiHandler: mcpHandler,
    defaultHandler: appHandler,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    // claude.ai registreert zichzelf (DCR).
    clientRegistrationEndpoint: '/oauth/register',
    // Alleen toegestane redirect-URI's (productie: enkel de callback van claude.ai).
    clientRegistrationCallback: ({ clientMetadata }) => {
      const uris = clientMetadata.redirect_uris;
      const ok =
        Array.isArray(uris) &&
        uris.length > 0 &&
        uris.every((u) => typeof u === 'string' && isAllowedRedirect(u, env));
      return ok
        ? undefined
        : { code: 'invalid_redirect_uri', description: 'Deze redirect-URI is niet toegestaan.' };
    },
    scopesSupported: [...SCOPES],
    requiredScopes: [...SCOPES],
    resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
    // Uniek op localhost (cookies gelden voor alle poorten), zie CLAUDE.md.
    cookiePrefix: '__Host-kt_oauth-',
    accessTokenTTL: 60 * 60,
  };
}

const providers = new Map<string, OAuthProvider<Env>>();
function providerFor(env: Env): OAuthProvider<Env> {
  const { origin } = appConfig(env);
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>(providerOptions(env));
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
