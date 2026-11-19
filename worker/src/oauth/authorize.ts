import {
  AuthorizationError,
  CimdFetchError,
  type ConsentDescription,
} from '@cloudflare/workers-oauth-provider';
import { getSession } from '../auth/session';
import { appConfig } from '../config';
import type { Env } from '../env';
import { isAllowedRedirect } from './redirects';

/**
 * /authorize: de toestemmingspagina van de OAuth-flow (claude.ai → krachttracker).
 * - Vraagt de passkey-sessie uit fase 3; geen aparte login.
 * - De sessiecookie is SameSite=Strict, dus bij de navigatie vanaf claude.ai stuurt de
 *   browser ze NIET mee. De pagina controleert dan same-origin of je ingelogd bent en
 *   laadt zichzelf één keer opnieuw (een same-site navigatie: nu gaat de cookie wel mee).
 * - POST (toestemming) controleert de Origin-header, zoals de muterende /api-routes.
 * - Enige scope: mcp:read. MCP is in v1 alleen lezend.
 */
export const SCOPES = ['mcp:read'] as const;
const USER_ID = 'rube';

const escape = (value: string) => value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/**
 * @param formTarget Origin waar de redirect NA het formulier heen gaat (de client). Chrome
 *   past form-action ook toe op die redirect; zonder dit wordt de terugkeer naar claude.ai
 *   geblokkeerd. Komt uit een redirect-URI die de allowlist al gecontroleerd heeft.
 */
function securityHeaders(headers = new Headers(), nonce?: string, formTarget?: string): Headers {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('X-Frame-Options', 'DENY');
  headers.set(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${formTarget ? ` ${formTarget}` : ''}; frame-ancestors 'none'` +
      (nonce ? `; script-src 'nonce-${nonce}'; connect-src 'self'` : ''),
  );
  headers.set('Cache-Control', 'no-store');
  // NIET 'no-referrer': dan stuurt de browser bij de POST van het toestemmingsformulier
  // `Origin: null` en weigert onze eigen Origin-controle het formulier (productiebug
  // 2026-11-19). 'same-origin' = echte Origin voor ons formulier, geen referrer naar
  // andere sites (zoals de redirect naar claude.ai).
  headers.set('Referrer-Policy', 'same-origin');
  return headers;
}

const STYLE = `<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;background:#0b0d10;color:#e8eaed;max-width:520px;margin:0 auto;padding:16px}
button,a.btn{display:block;width:100%;min-height:52px;margin:10px 0;border-radius:12px;font:inherit;font-weight:600;text-align:center;line-height:52px;text-decoration:none}
.ok{background:#7cc4ff;color:#06121d;border:0}.no{background:#1f242b;color:#e8eaed;border:1px solid #262a31}
.muted{color:#9aa0a6}.warn{color:#f2cc60}</style>`;

function page(
  title: string,
  body: string,
  status = 200,
  headers?: Headers,
  nonce?: string,
  formTarget?: string,
) {
  return new Response(
    `<!doctype html><html lang="nl"><meta charset="utf-8"><title>${escape(title)}</title>${STYLE}<body>${body}</body></html>`,
    { status, headers: securityHeaders(headers, nonce, formTarget) },
  );
}

const newNonce = () => crypto.randomUUID().replace(/-/g, '');

/** Geen (meegestuurde) sessie: same-origin nakijken en zo nodig één keer herladen. */
function loginNeededPage(): Response {
  const nonce = newNonce();
  return page(
    'Inloggen nodig',
    `<h1>Krachttracker</h1>
<p id="msg" class="muted">Even controleren of je ingelogd bent…</p>
<a class="btn ok" href="/" target="_blank" rel="noopener">Inloggen in de app</a>
<button class="no" id="retry" type="button">Opnieuw proberen</button>
<script nonce="${nonce}">
const KEY = 'kt-authorize-bounce';
document.getElementById('retry').onclick = () => { sessionStorage.removeItem(KEY); location.replace(location.href); };
fetch('/api/auth/status', { credentials: 'same-origin' }).then((r) => r.json()).then((s) => {
  if (s.authenticated && !sessionStorage.getItem(KEY)) {
    sessionStorage.setItem(KEY, '1');
    location.replace(location.href);
  } else {
    document.getElementById('msg').textContent = s.authenticated
      ? 'Je bent ingelogd, maar de sessie kwam niet mee. Probeer opnieuw.'
      : 'Log eerst in met je passkey in de app (nieuw tabblad) en kies dan "Opnieuw proberen".';
  }
}).catch(() => { document.getElementById('msg').textContent = 'Geen verbinding.'; });
</script>`,
    200,
    undefined,
    nonce,
  );
}

function consentPage(
  details: ConsentDescription,
  redirectUri: string,
  handle: string,
  headers: Headers,
): Response {
  const verified = details.clientDomain
    ? `Gepubliceerd door <strong>${escape(details.clientDomain)}</strong>.`
    : 'Deze app registreerde zichzelf; de naam is niet geverifieerd.';
  const nonce = newNonce();
  return page(
    'Toegang geven',
    `<h1>${escape(details.clientName)} toegang geven?</h1>
<p>${verified} De toegang gaat naar <strong>${escape(details.redirectHost)}</strong>.</p>
<p class="muted">Redirect-URI: <code>${escape(redirectUri)}</code></p>
${details.redirectIsLoopback ? '<p class="warn"><strong>Dit stuurt toegang naar een app op deze computer.</strong> Ga alleen verder als je daar net zelf de koppeling startte.</p>' : ''}
<p class="muted">Alleen <strong>lezen</strong>: historie, doelen, PR's, volume en gewicht. Er kan niets gewijzigd of verwijderd worden.</p>
<form method="post">
<input type="hidden" name="handle" value="${escape(handle)}">
<button class="ok" name="decision" value="approve">Toestaan (alleen lezen)</button>
<button class="no" name="decision" value="deny">Weigeren</button>
</form>
<script nonce="${nonce}">sessionStorage.removeItem('kt-authorize-bounce')</script>`,
    200,
    headers,
    nonce,
    new URL(redirectUri).origin,
  );
}

function renderError(error: unknown): Response {
  if (error instanceof AuthorizationError && error.redirectTo) {
    return Response.redirect(error.redirectTo, 302);
  }
  if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
    const message =
      error instanceof AuthorizationError
        ? error.description
        : 'Deze app kon niet geverifieerd worden.';
    return page(
      'Fout',
      `<h1>Koppelen lukt niet</h1><p>${escape(message ?? 'Ongeldig verzoek.')}</p>`,
      400,
    );
  }
  throw error;
}

export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (request.method === 'GET') {
      const authRequest = await oauth.parseAuthRequest(request);
      // Tweede controle naast de registratie: nooit een code naar een andere bestemming.
      if (!isAllowedRedirect(authRequest.redirectUri, env)) {
        return page('Geweigerd', '<h1>Deze redirect-URI is niet toegestaan.</h1>', 400);
      }
      const session = await getSession(env.DB, request, Date.now());
      if (!session) return loginNeededPage();
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      return consentPage(details, authRequest.redirectUri, consent.handle, consent.headers);
    }

    if (request.method === 'POST') {
      if (request.headers.get('Origin') !== appConfig(env).origin) {
        return page('Geweigerd', '<h1>Verzoek komt niet van de app zelf.</h1>', 403);
      }
      const session = await getSession(env.DB, request, Date.now());
      if (!session) return page('Inloggen nodig', '<h1>Log eerst in met je passkey.</h1>', 401);

      const form = await request.formData();
      const handle = String(form.get('handle') ?? '');
      if (form.get('decision') !== 'approve') {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      // Scope staat vast op mcp:read, wat het formulier ook meestuurt.
      const approved = await oauth.approveConsent(request, handle, { scope: [...SCOPES] });
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: USER_ID,
        metadata: { passkeyId: session.passkeyId },
        scope: approved.request.scope,
        props: { userId: USER_ID },
      });
      approved.headers.set('Location', redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }

    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, POST' } });
  } catch (error) {
    return renderError(error);
  }
}
