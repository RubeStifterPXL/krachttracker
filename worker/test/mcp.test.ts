import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { readOnlyDb } from '../src/mcp/readonly-db';
import { SEED_ALIAS_IDS } from '@fit/core';
import { revokeAllOAuth } from '../scripts/oauth-revoke.mjs';
import { getOAuthApi } from '@cloudflare/workers-oauth-provider';
import { providerOptions } from '../src/index';
import { isAllowedRedirect } from '../src/oauth/redirects';
import { clientsToPrune, pruneUnusedClients, USER_ID } from '../src/oauth/prune';
import { BENCH, ORIGIN, SEEDED_EXERCISES, SESSION_COOKIE_HEADER } from './helpers';

/**
 * MCP-spike (fase 3b): OAuth via @cloudflare/workers-oauth-provider, /mcp ALLEEN LEZEND.
 * De volledige flow zoals claude.ai hem doet: registreren (DCR) → /authorize met de
 * passkey-sessie → toestemming → code → token (PKCE) → /mcp met Bearer, zonder Origin.
 */
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const RESOURCE = `${ORIGIN}/mcp`;
const fetchWorker = (path: string, init?: RequestInit) =>
  exports.default.fetch(`${ORIGIN}${path}`, init);

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  return { verifier, challenge: b64url(digest) };
}

async function registerClient(): Promise<string> {
  const res = await fetchWorker('/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Testclient',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

function authorizeUrl(clientId: string, challenge: string) {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'staat-123',
    scope: 'mcp:read',
    resource: RESOURCE,
  });
  return `/authorize?${q}`;
}

const cookiesFrom = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');

/** Toestemmingspagina tonen en goedkeuren; geeft de redirect (met ?code=) terug. */
async function approve(clientId: string, challenge: string, init: { origin?: string } = {}) {
  const page = await fetchWorker(authorizeUrl(clientId, challenge), {
    headers: { Cookie: SESSION_COOKIE_HEADER },
  });
  expect(page.status).toBe(200);
  const html = await page.text();
  const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1];
  expect(handle, 'consent-handle in de pagina').toBeTruthy();

  const form = new URLSearchParams({ handle: handle as string, decision: 'approve' });
  form.append('scope', 'mcp:read');
  return fetchWorker(authorizeUrl(clientId, challenge), {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      Cookie: `${SESSION_COOKIE_HEADER}; ${cookiesFrom(page)}`,
      Origin: init.origin ?? ORIGIN,
    },
    body: form,
  });
}

async function accessToken(): Promise<string> {
  const clientId = await registerClient();
  const { verifier, challenge } = await pkce();
  const redirect = await approve(clientId, challenge);
  expect(redirect.status).toBe(302);
  const location = new URL(redirect.headers.get('Location') as string);
  expect(location.origin + location.pathname).toBe(REDIRECT);
  expect(location.searchParams.get('state')).toBe('staat-123');

  const token = await fetchWorker('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: location.searchParams.get('code') as string,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: RESOURCE,
    }),
  });
  expect(token.status).toBe(200);
  return ((await token.json()) as { access_token: string }).access_token;
}

let rpcId = 0;
/** JSON-RPC naar /mcp zoals een MCP-client het doet: Bearer-token, GEEN Origin-header. */
async function mcp(token: string | null, method: string, params: unknown = {}) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
  };
  if (token) headers.authorization = `Bearer ${token}`;
  return fetchWorker('/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
}

async function mcpJson(token: string, method: string, params: unknown = {}) {
  const res = await mcp(token, method, params);
  expect(res.status).toBe(200);
  return (await res.json()) as { result?: any; error?: { code: number; message: string } };
}

async function dbFingerprint() {
  const [seq, sets, exercises] = await env.DB.batch<{ n: number }>([
    env.DB.prepare('SELECT seq AS n FROM sync_state WHERE id = 1'),
    env.DB.prepare('SELECT count(*) AS n FROM sets'),
    env.DB.prepare(
      "SELECT count(*) AS n FROM exercises WHERE deleted_at IS NULL AND name NOT LIKE '%MCP%'",
    ),
  ]);
  return [seq, sets, exercises].map((r) => r?.results[0]?.n);
}

describe('MCP: zonder geldig OAuth-token geen toegang', () => {
  it('geen token → 401 met verwijzing naar de resource-metadata', async () => {
    const res = await mcp(null, 'tools/list');
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toMatch(/resource_metadata=/);
  });

  it('verzonnen token → 401', async () => {
    expect((await mcp('nep-token', 'tools/list')).status).toBe(401);
  });

  it('de app-sessiecookie is geen OAuth-token → 401', async () => {
    const res = await fetchWorker('/mcp', {
      method: 'POST',
      headers: { Cookie: SESSION_COOKIE_HEADER, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(401);
  });

  it('metadata van de authorization server is publiek', async () => {
    const res = await fetchWorker('/.well-known/oauth-authorization-server');
    expect(res.status).toBe(200);
    const meta = (await res.json()) as { authorization_endpoint: string; token_endpoint: string };
    expect(meta.authorization_endpoint).toBe(`${ORIGIN}/authorize`);
    expect(meta.token_endpoint).toBe(`${ORIGIN}/oauth/token`);
  });
});

describe('/authorize vraagt de passkey-sessie', () => {
  it('zonder sessie: geen toestemmingsformulier', async () => {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    const res = await fetchWorker(authorizeUrl(clientId, challenge));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toMatch(/name="handle"/);
    expect(html).toMatch(/Inloggen/);
  });

  it('toestemming geven zonder sessie kan niet', async () => {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    const res = await fetchWorker(authorizeUrl(clientId, challenge), {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', Origin: ORIGIN },
      body: new URLSearchParams({ handle: 'x', decision: 'approve' }),
    });
    expect(res.status).toBe(401);
  });

  it('toestemmingsformulier met een vreemde Origin → 403', async () => {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    const res = await approve(clientId, challenge, { origin: 'https://kwaadaardig.example' });
    expect(res.status).toBe(403);
  });

  it('de pagina toont de client en waar de toegang naartoe gaat, en laat zich niet framen', async () => {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    const res = await fetchWorker(authorizeUrl(clientId, challenge), {
      headers: { Cookie: SESSION_COOKIE_HEADER },
    });
    const html = await res.text();
    expect(html).toContain('Testclient');
    expect(html).toContain('claude.ai');
    expect(
      res.headers.get('X-Frame-Options') ?? res.headers.get('Content-Security-Policy'),
    ).toMatch(/DENY|frame-ancestors 'none'/i);
  });
});

describe('MCP met geldig token (zonder Origin-header)', () => {
  it('ping: servertijd en aantal oefeningen', async () => {
    const token = await accessToken();
    const init = await mcpJson(token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    });
    expect(init.result?.serverInfo?.name).toBe('krachttracker');

    const res = await mcpJson(token, 'tools/call', { name: 'ping', arguments: {} });
    const data = JSON.parse(res.result.content[0].text);
    expect(data.exerciseCount).toBe(SEEDED_EXERCISES);
    expect(Math.abs(Date.parse(data.serverTime) - Date.now())).toBeLessThan(60_000);
  });

  it('get_next_targets op naam: doelen zoals het logscherm', async () => {
    const token = await accessToken();
    const res = await mcpJson(token, 'tools/call', {
      name: 'get_next_targets',
      arguments: { exercise: 'bankdrukken (stang)' },
    });
    const data = JSON.parse(res.result.content[0].text);
    expect(data.exercise.id).toBe(BENCH);
    expect(data.targets).toHaveLength(2);
  });
});

describe('MCP is ALLEEN LEZEND: schrijven is onmogelijk', () => {
  it('tools/list bevat alleen leestools, allemaal readOnlyHint', async () => {
    const token = await accessToken();
    const { result } = await mcpJson(token, 'tools/list');
    const tools = result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[];
    expect(tools.map((t) => t.name).sort()).toEqual([
      'calculate_batch',
      'get_bodyweight',
      'get_exercise_history',
      'get_measurements',
      'get_next_targets',
      'get_phases',
      'get_prs',
      'get_weekly_volume',
      'get_workouts',
      'list_exercises',
      'list_templates',
      'ping',
    ]);
    for (const t of tools) expect(t.annotations?.readOnlyHint, t.name).toBe(true);
    expect(tools.map((t) => t.name).join(' ')).not.toMatch(/log|create|update|delete|set_|write/);
  });

  it('een schrijftool aanroepen faalt en verandert niets in de database', async () => {
    const token = await accessToken();
    const before = await dbFingerprint();
    for (const name of ['log_set', 'log_bodyweight', 'create_exercise', 'sync', 'delete_set']) {
      const res = await mcpJson(token, 'tools/call', {
        name,
        arguments: { id: 'x', weightKg: 100, reps: 5 },
      });
      const failed = res.error !== undefined || res.result?.isError === true;
      expect(failed, name).toBe(true);
    }
    expect(await dbFingerprint()).toEqual(before);
  });

  it('het OAuth-token geeft geen toegang tot het schrijfpad van de app (/api/sync)', async () => {
    const token = await accessToken();
    const res = await fetchWorker('/api/sync', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        Origin: ORIGIN,
      },
      body: JSON.stringify({ since: 0, changes: {} }),
    });
    expect(res.status).toBe(401);
  });

  it('de database-wrapper van MCP weigert elke schrijfopdracht', async () => {
    const db = readOnlyDb(env.DB);
    for (const sql of [
      'INSERT INTO sets (id) VALUES (1)',
      'UPDATE exercises SET name = 1',
      'DELETE FROM sets',
      'DROP TABLE sets',
      '  insert into sets (id) values (1)',
      'WITH x AS (SELECT 1) DELETE FROM sets',
      'SELECT 1; DELETE FROM sets',
      'REPLACE INTO sets (id) VALUES (1)',
      'PRAGMA writable_schema = 1',
    ]) {
      expect(() => db.prepare(sql), sql).toThrow(/alleen lezen/i);
    }
    await expect(async () => db.batch([])).rejects.toThrow(/alleen lezen/i);
    await expect(async () => db.exec('DELETE FROM sets')).rejects.toThrow(/alleen lezen/i);
    expect((await db.prepare('SELECT 1 AS n').first<{ n: number }>())?.n).toBe(1);
  });
});

describe('redirect-URI-allowlist', () => {
  const register = (redirect_uris: string[], ip = '203.0.113.9') =>
    fetchWorker('/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({
        client_name: 'Allowlist-test',
        redirect_uris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
      }),
    });

  it('productie: alleen de callback van claude.ai, geen localhost of andere sites', () => {
    const prod = {
      APP_ORIGIN: 'https://fitnesstracker.rube.workers.dev',
      RP_ID: 'fitnesstracker.rube.workers.dev',
    };
    expect(isAllowedRedirect('https://claude.ai/api/mcp/auth_callback', prod)).toBe(true);
    for (const uri of [
      'http://127.0.0.1:33418/callback',
      'http://localhost:6274/oauth/callback',
      'https://claude.ai/api/mcp/auth_callback/extra',
      'https://claude.ai/api/mcp/auth_callback?x=1',
      'https://claude.ai.kwaadaardig.example/api/mcp/auth_callback',
      'http://claude.ai/api/mcp/auth_callback',
      'https://kwaadaardig.example/cb',
      'niet-een-url',
    ]) {
      expect(isAllowedRedirect(uri, prod), uri).toBe(false);
    }
  });

  it('lokaal (APP_ORIGIN localhost): ook loopback-redirects voor de testclient', () => {
    const local = { APP_ORIGIN: 'http://localhost:5180', RP_ID: 'localhost' };
    expect(isAllowedRedirect('http://127.0.0.1:33418/callback', local)).toBe(true);
    expect(isAllowedRedirect('http://localhost:6274/oauth/callback', local)).toBe(true);
    expect(isAllowedRedirect('https://claude.ai/api/mcp/auth_callback', local)).toBe(true);
    expect(isAllowedRedirect('https://kwaadaardig.example/cb', local)).toBe(false);
    expect(isAllowedRedirect('http://192.168.1.5:33418/cb', local)).toBe(false);
  });

  it('registratie met een andere redirect-URI wordt geweigerd', async () => {
    const res = await register(['https://kwaadaardig.example/cb']);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_redirect_uri' });
    const mixed = await register([REDIRECT, 'https://kwaadaardig.example/cb']);
    expect(mixed.status).toBe(400);
  });

  it('authorize met een niet-geregistreerde redirect-URI wordt geweigerd (geen redirect)', async () => {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    const url = authorizeUrl(clientId, challenge).replace(
      encodeURIComponent(REDIRECT),
      encodeURIComponent('https://kwaadaardig.example/cb'),
    );
    const res = await fetchWorker(url, {
      redirect: 'manual',
      headers: { Cookie: SESSION_COOKIE_HEADER },
    });
    expect(res.status).toBe(400);
    expect(res.headers.get('Location')).toBeNull();
  });

  it('de toestemmingspagina toont de volledige redirect-URI', async () => {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    const res = await fetchWorker(authorizeUrl(clientId, challenge), {
      headers: { Cookie: SESSION_COOKIE_HEADER },
    });
    expect(await res.text()).toContain(REDIRECT);
  });
});

describe('redirect-URI-allowlist: tweede controle bij /authorize', () => {
  it('ook een client die de registratie omzeilde (vooraf geregistreerd) krijgt geen code naar een andere site', async () => {
    const oauth = getOAuthApi(providerOptions(env), env);
    const client = await oauth.createClient({
      clientName: 'Vooraf geregistreerd',
      redirectUris: ['https://kwaadaardig.example/cb'],
      tokenEndpointAuthMethod: 'none',
    });
    const { challenge } = await pkce();
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: client.clientId,
      redirect_uri: 'https://kwaadaardig.example/cb',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 's',
      scope: 'mcp:read',
      resource: RESOURCE,
    });
    const res = await fetchWorker(`/authorize?${q}`, {
      redirect: 'manual',
      headers: { Cookie: SESSION_COOKIE_HEADER },
    });
    expect(res.status).toBe(400);
    expect(res.headers.get('Location')).toBeNull();
    expect(await res.text()).not.toMatch(/name="handle"/);
  });
});

describe('rate-limit op de OAuth-endpoints (beschermt het KV-schrijfquotum)', () => {
  const registerFrom = (ip: string) =>
    fetchWorker('/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({
        client_name: 'Bot',
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
      }),
    });
  const kvClients = async () => (await env.OAUTH_KV.list({ prefix: 'client:' })).keys.length;

  it('registreren: 10 per uur per IP, daarna 429 zonder iets in KV te schrijven', async () => {
    for (let i = 0; i < 10; i++) expect((await registerFrom('198.51.100.30')).status).toBe(201);
    const before = await kvClients();
    expect(before).toBeGreaterThanOrEqual(10);
    const blocked = await registerFrom('198.51.100.30');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await kvClients()).toBe(before);
    expect((await registerFrom('198.51.100.31')).status).toBe(201); // ander IP mag nog
  });

  it('registreren: ook over alle IP-adressen samen begrensd (30 per uur)', async () => {
    for (let i = 0; i < 30; i++)
      expect((await registerFrom(`198.51.100.${100 + i}`)).status).toBe(201);
    expect((await registerFrom('198.51.100.250')).status).toBe(429);
  });

  it('token: 60 per 5 minuten per IP, daarna 429', async () => {
    const tokenFrom = (ip: string) =>
      fetchWorker('/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ip },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: 'nep',
          client_id: 'nep',
        }),
      });
    for (let i = 0; i < 60; i++) expect((await tokenFrom('198.51.100.40')).status).not.toBe(429);
    const blocked = await tokenFrom('198.51.100.40');
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ error: 'temporarily_unavailable' });
  });
});

describe('connector-toegang schuivend: 30 dagen na het laatste gebruik (beslissing 2026-12-18)', () => {
  const DAY = 24 * 60 * 60;

  async function codeExchange() {
    const clientId = await registerClient();
    const { verifier, challenge } = await pkce();
    const location = new URL(
      (await approve(clientId, challenge)).headers.get('Location') as string,
    );
    const res = await fetchWorker('/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: location.searchParams.get('code') as string,
        redirect_uri: REDIRECT,
        client_id: clientId,
        code_verifier: verifier,
        resource: RESOURCE,
      }),
    });
    expect(res.status).toBe(200);
    const { refresh_token } = (await res.json()) as { refresh_token: string };
    return { clientId, refreshToken: refresh_token };
  }

  async function grantOf(clientId: string) {
    const oauth = getOAuthApi(providerOptions(env), env);
    const { items } = await oauth.listUserGrants(USER_ID);
    const grant = items.find((g) => g.clientId === clientId);
    if (!grant) throw new Error('geen grant');
    return grant;
  }

  it('elke refresh schuift de vervaldatum op naar 30 dagen na dat gebruik', async () => {
    const { clientId, refreshToken } = await codeExchange();
    const before = (await grantOf(clientId)).expiresAt as number;
    expect(before - Date.now() / 1000).toBeGreaterThan(29 * DAY);

    await new Promise((r) => setTimeout(r, 2100));
    const refreshed = await fetchWorker('/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
      }),
    });
    expect(refreshed.status).toBe(200);
    const after = (await grantOf(clientId)).expiresAt as number;
    // Vast = exact dezelfde vervaldatum; schuivend = ~2 s later.
    expect(after - before).toBeGreaterThanOrEqual(2);
    expect(after - Date.now() / 1000).toBeLessThanOrEqual(30 * DAY + 5);
  });

  it('een door claude.ai geregistreerde client vervalt niet meer na een vaste 90 dagen', async () => {
    expect(providerOptions(env).clientRegistrationTTL).toBeUndefined();
    expect('clientRegistrationTTL' in providerOptions(env)).toBe(true);
    const clientId = await registerClient();
    const key = (await env.OAUTH_KV.list({ prefix: `client:${clientId}` })).keys[0];
    expect(key?.expiration).toBeUndefined();
  });

  it('opruimregel: alleen oude clients zonder levende toegang', () => {
    const now = Date.UTC(2027, 5, 1);
    const s = now / 1000;
    const clients = [
      { clientId: 'oud-ongebruikt', registrationDate: s - 100 * DAY },
      { clientId: 'oud-in-gebruik', registrationDate: s - 400 * DAY },
      { clientId: 'oud-verlopen', registrationDate: s - 100 * DAY },
      { clientId: 'nieuw', registrationDate: s - 10 * DAY },
      { clientId: 'zonder-datum' },
    ];
    const grants = [
      { clientId: 'oud-in-gebruik', expiresAt: s + 20 * DAY },
      { clientId: 'oud-verlopen', expiresAt: s - 1 },
    ];
    expect(clientsToPrune(clients, grants, now).sort()).toEqual([
      'oud-ongebruikt',
      'oud-verlopen',
      'zonder-datum',
    ]);
  });

  it('opruimstap via de OAuth-bibliotheek: nu niets, 91 dagen later de ongebruikte weg', async () => {
    const used = (await codeExchange()).clientId;
    const unused = await registerClient();
    const oauth = getOAuthApi(providerOptions(env), env);
    // Nu is niets 90 dagen oud: niets gewist, beide clients werken nog.
    expect(await pruneUnusedClients(oauth, Date.now())).toBe(0);
    expect(await oauth.lookupClient(unused)).not.toBeNull();
    // 91 dagen later zonder gebruik (de 30 dagen van `used` zijn dan ook voorbij): beide weg.
    const later = Date.now() + 91 * DAY * 1000;
    expect(await pruneUnusedClients(oauth, later)).toBeGreaterThanOrEqual(2);
    expect(await oauth.lookupClient(unused)).toBeNull();
    expect(await oauth.lookupClient(used)).toBeNull();
  });
});

describe('noodpad: alle OAuth-toegangen intrekken (npm run revoke-oauth)', () => {
  /** Zelfde store-interface als het CLI-script, maar rechtstreeks op de KV-binding. */
  const kvStore = (kv: KVNamespace) => ({
    async list(prefix: string) {
      const names: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await kv.list({ prefix, ...(cursor ? { cursor } : {}) });
        names.push(...page.keys.map((k) => k.name));
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      return names;
    },
    async deleteMany(keys: string[]) {
      await Promise.all(keys.map((k) => kv.delete(k)));
    },
  });

  it('na het intrekken werken access- en refresh-tokens niet meer; clients blijven', async () => {
    const clientId = await registerClient();
    const { verifier, challenge } = await pkce();
    const location = new URL(
      (await approve(clientId, challenge)).headers.get('Location') as string,
    );
    const tokenRes = await fetchWorker('/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: location.searchParams.get('code') as string,
        redirect_uri: REDIRECT,
        client_id: clientId,
        code_verifier: verifier,
        resource: RESOURCE,
      }),
    });
    const { access_token, refresh_token } = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(refresh_token).toBeTruthy();
    expect((await mcp(access_token, 'tools/list')).status).toBe(200);

    const clientsBefore = (await env.OAUTH_KV.list({ prefix: 'client:' })).keys.length;
    const result = await revokeAllOAuth(kvStore(env.OAUTH_KV));
    expect(result.grants).toBeGreaterThanOrEqual(1);
    expect(result.tokens).toBeGreaterThanOrEqual(1);

    expect((await mcp(access_token, 'tools/list')).status).toBe(401);
    const refreshed = await fetchWorker('/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token,
        client_id: clientId,
      }),
    });
    expect(refreshed.status).toBe(400);
    expect((await env.OAUTH_KV.list({ prefix: 'grant:' })).keys).toHaveLength(0);
    expect((await env.OAUTH_KV.list({ prefix: 'token:' })).keys).toHaveLength(0);
    expect((await env.OAUTH_KV.list({ prefix: 'client:' })).keys.length).toBe(clientsBefore);
  });

  it('niets te doen = 0 ingetrokken, geen fout', async () => {
    const store = { list: async () => [] as string[], deleteMany: async () => {} };
    expect(await revokeAllOAuth(store)).toEqual({ grants: 0, tokens: 0 });
  });
});

/**
 * Origin-header die een browser meestuurt bij een formulier-POST, volgens de Fetch-spec
 * ("append a request Origin header"): bij niet-GET/HEAD hangt hij af van de
 * Referrer-Policy van de PAGINA. Bij no-referrer stuurt de browser letterlijk "null".
 */
function browserFormOrigin(referrerPolicy: string | null, pageUrl: string, targetUrl: string) {
  const page = new URL(pageUrl);
  const target = new URL(targetUrl);
  const policy =
    (referrerPolicy ?? '').split(',').pop()?.trim() || 'strict-origin-when-cross-origin';
  const downgrade = page.protocol === 'https:' && target.protocol === 'http:';
  switch (policy) {
    case 'no-referrer':
      return 'null';
    case 'same-origin':
      return page.origin === target.origin ? page.origin : 'null';
    case 'no-referrer-when-downgrade':
    case 'strict-origin':
    case 'strict-origin-when-cross-origin':
      return downgrade ? 'null' : page.origin;
    default:
      return page.origin;
  }
}

describe('echte browser-flow vanaf claude.ai (regressie productiebug 2026-11-19)', () => {
  it('cross-site navigatie → bounce → toestemming → POST met de Origin die de browser stuurt → code', async () => {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    const url = `${ORIGIN}${authorizeUrl(clientId, challenge)}`;

    // 1. Top-level navigatie vanaf claude.ai: geen Origin bij GET, SameSite=Strict-cookie
    //    gaat NIET mee. Mag nooit geweigerd worden; toont de bounce-pagina.
    const crossSite = await exports.default.fetch(url, {
      headers: {
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
        Referer: 'https://claude.ai/settings/connectors',
      },
    });
    expect(crossSite.status).toBe(200);
    expect(await crossSite.text()).not.toMatch(/niet van de app zelf/);

    // 2. Bounce: de pagina laadt zichzelf opnieuw (same-origin), nu gaat de cookie mee.
    const consent = await exports.default.fetch(url, {
      headers: {
        Cookie: SESSION_COOKIE_HEADER,
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-Mode': 'navigate',
      },
    });
    expect(consent.status).toBe(200);
    const handle = /name="handle" value="([^"]+)"/.exec(await consent.text())?.[1] as string;
    expect(handle).toBeTruthy();

    // 3. Klik op Toestaan: de browser kiest de Origin op basis van de Referrer-Policy.
    const origin = browserFormOrigin(consent.headers.get('Referrer-Policy'), url, url);
    expect(origin).toBe(ORIGIN);
    const approved = await exports.default.fetch(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        Cookie: `${SESSION_COOKIE_HEADER}; ${cookiesFrom(consent)}`,
        Origin: origin,
        'Sec-Fetch-Site': 'same-origin',
      },
      body: new URLSearchParams({ handle, decision: 'approve' }),
    });
    expect(approved.status).toBe(302);
    expect(
      new URL(approved.headers.get('Location') as string).searchParams.get('code'),
    ).toBeTruthy();
  });

  it('de Origin-controle op de POST blijft: Origin "null" of een andere site → 403', async () => {
    for (const origin of ['null', 'https://claude.ai']) {
      const clientId = await registerClient();
      const { challenge } = await pkce();
      const res = await approve(clientId, challenge, { origin });
      expect(res.status, origin).toBe(403);
    }
  });

  it('geen enkele pagina van de OAuth-flow zet Referrer-Policy no-referrer (anders Origin: null)', async () => {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    for (const cookie of [undefined, SESSION_COOKIE_HEADER]) {
      const res = await fetchWorker(authorizeUrl(clientId, challenge), {
        headers: cookie ? { Cookie: cookie } : {},
      });
      const policy = res.headers.get('Referrer-Policy') ?? '';
      expect(policy).not.toMatch(/no-referrer(?!-)/);
    }
  });
});

describe('CSP van de toestemmingspagina laat de echte browser-flow toe', () => {
  const csp = (res: Response) =>
    Object.fromEntries(
      (res.headers.get('Content-Security-Policy') ?? '')
        .split(';')
        .map((d) => d.trim().split(/\s+/))
        .map(([name, ...values]) => [name, values]),
    ) as Record<string, string[]>;

  async function consentResponse() {
    const clientId = await registerClient();
    const { challenge } = await pkce();
    return fetchWorker(authorizeUrl(clientId, challenge), {
      headers: { Cookie: SESSION_COOKIE_HEADER },
    });
  }

  it('form-action staat de redirect na het formulier toe (Chrome controleert ook de redirect)', async () => {
    const policy = csp(await consentResponse());
    expect(policy['form-action']).toContain("'self'");
    expect(policy['form-action']).toContain(new URL(REDIRECT).origin); // https://claude.ai
    expect(policy['form-action']).not.toContain('*');
    expect(policy['form-action']).not.toContain('https:');
  });

  it('elk inline-script heeft de nonce uit de CSP (anders blokkeert de browser het)', async () => {
    for (const res of [
      await consentResponse(),
      await fetchWorker(
        authorizeUrl(await registerClient(), (await pkce()).challenge), // zonder sessie: bounce
      ),
    ]) {
      const policy = csp(res);
      const html = await res.text();
      const scripts = [...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1] ?? '');
      expect(scripts.length).toBeGreaterThan(0);
      for (const attrs of scripts) {
        const nonce = /nonce="([^"]+)"/.exec(attrs)?.[1];
        expect(nonce, attrs).toBeTruthy();
        expect(policy['script-src']).toContain(`'nonce-${nonce}'`);
      }
    }
  });
});

describe('MCP: oefeningen vinden zonder te raden', () => {
  const call = async (token: string, name: string, args: Record<string, unknown>) => {
    const res = await mcpJson(token, 'tools/call', { name, arguments: args });
    return { isError: res.result?.isError === true, data: JSON.parse(res.result.content[0].text) };
  };

  it('list_exercises: alle 32 seed-oefeningen met id, naam en spiergroepen', async () => {
    const token = await accessToken();
    const { data } = await call(token, 'list_exercises', {});
    expect(data.exercises).toHaveLength(SEEDED_EXERCISES);
    expect(data.exercises.find((e: any) => e.id === BENCH)).toMatchObject({
      name: 'Bench press (barbell)',
      primaryMuscles: ['borst'],
      secondaryMuscles: ['triceps', 'schouders'],
    });
    expect(data.exercises.find((e: any) => e.id === BENCH).aliases).toContain('bench press');
  });

  it('list_exercises met filter op spiergroep en zoekterm', async () => {
    const token = await accessToken();
    const borst = (await call(token, 'list_exercises', { muscle: 'borst' })).data.exercises;
    expect(borst.map((e: any) => e.name)).toContain('Cable fly');
    expect(
      borst.every((e: any) => [...e.primaryMuscles, ...e.secondaryMuscles].includes('borst')),
    ).toBe(true);
    const bench = (await call(token, 'list_exercises', { query: 'bench' })).data.exercises;
    expect(bench.map((e: any) => e.name).sort()).toEqual(
      [
        'Bench press (barbell)',
        'Bench press (dumbbells)',
        'Incline bench press (dumbbells)',
      ].sort(),
    );
  });

  it.each(['bench', 'Bench Press', 'bankdrukken (stang)'])(
    'get_next_targets("%s") → Bench press (barbell)',
    async (q) => {
      const token = await accessToken();
      const { isError, data } = await call(token, 'get_next_targets', { exercise: q });
      expect(isError).toBe(false);
      expect(data.exercise.id).toBe(BENCH);
      expect(data.targets).toHaveLength(2);
    },
  );

  it('get_next_targets("Bankdrukken") → kandidaten, geen fout', async () => {
    const token = await accessToken();
    const { isError, data } = await call(token, 'get_next_targets', { exercise: 'Bankdrukken' });
    expect(isError).toBe(false);
    expect(data.ambiguous).toBe(true);
    expect(data.candidates.map((c: any) => c.name)).toHaveLength(3);
    expect(data.hint).toMatch(/list_exercises|id/);
  });

  it('get_next_targets("zumba") → fout met de verwijzing naar list_exercises', async () => {
    const token = await accessToken();
    const { isError, data } = await call(token, 'get_next_targets', { exercise: 'zumba' });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/list_exercises/);
  });

  it('beschrijvingen zeggen: gebruik list_exercises als je de exacte naam niet kent', async () => {
    const token = await accessToken();
    const { result } = await mcpJson(token, 'tools/list');
    const targets = result.tools.find((t: any) => t.name === 'get_next_targets');
    expect(targets.description).toMatch(/gebruik list_exercises als je de exacte naam niet kent/i);
    expect(targets.inputSchema.properties.exercise.description).toMatch(/list_exercises/);
  });

  it('elke alias hangt aan een echte seed-UUID uit de migratie', async () => {
    const seed = env.TEST_MIGRATIONS.find((m) => m.name.includes('seed_exercises'));
    const sql = (seed?.queries ?? []).join('\n');
    for (const id of SEED_ALIAS_IDS) expect(sql, id).toContain(`'${id}'`);
    expect(SEED_ALIAS_IDS.length).toBe(SEEDED_EXERCISES);
  });
});
