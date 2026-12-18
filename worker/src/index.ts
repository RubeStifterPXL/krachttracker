import { OAuthProvider, type OAuthProviderOptions } from '@cloudflare/workers-oauth-provider';
import { api } from './api';
import { runBackup } from './backup';
import { appConfig, hostAllowed } from './config';
import type { Env } from './env';
import { clientIp, hitRateLimit, LIMITS, type RateLimitRule } from './auth/ratelimit';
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

/**
 * Rate-limit vóór de OAuth-provider: geweigerde verzoeken komen nooit aan KV
 * (schrijfquotum van het gratis plan). Tellers in D1, zoals bij de login.
 */
async function oauthRateLimit(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (request.method !== 'POST') return null;
  const ip = clientIp(request);
  const rules: [RateLimitRule, string][] =
    path === '/oauth/register'
      ? [
          [LIMITS.oauthRegister, ip],
          [LIMITS.oauthRegisterGlobal, 'all'],
        ]
      : path === '/oauth/token'
        ? [[LIMITS.oauthToken, ip]]
        : [];
  for (const [rule, subject] of rules) {
    const result = await hitRateLimit(env.DB, rule, subject, Date.now());
    if (!result.allowed) {
      return Response.json(
        {
          error: 'temporarily_unavailable',
          error_description: 'Te veel verzoeken. Probeer het later opnieuw.',
        },
        { status: 429, headers: { 'Retry-After': String(result.retryAfterSeconds) } },
      );
    }
  }
  return null;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    // Allereerst: lokale config op een niet-lokale host = weigeren (fail closed).
    if (!hostAllowed(env, request.url)) {
      return Response.json(
        { error: 'host_mismatch', message: 'Deze Worker is niet voor deze host geconfigureerd.' },
        { status: 421 },
      );
    }
    const limited = await oauthRateLimit(request, env);
    if (limited) return limited;
    return providerFor(env).fetch(request, env, ctx);
  },

  /** Wekelijkse back-up (cron maandag 03:00 UTC) naar BACKUP_KV, laatste 8 versies. */
  async scheduled(controller, env, _ctx): Promise<void> {
    const result = await runBackup(env.DB, env.BACKUP_KV, controller.scheduledTime);
    // Alleen aantallen, nooit inhoud.
    console.warn(
      `Back-up ${result.key}: ${result.rows} rijen, ${result.bytes} bytes, ${result.pruned} oude versie(s) gewist.`,
    );
  },
} satisfies ExportedHandler<Env>;
