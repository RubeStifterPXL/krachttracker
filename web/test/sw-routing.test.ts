import { describe, expect, it } from 'vitest';
// Plain JS: wordt letterlijk in de service worker geplakt (zie web/sw-plugin.ts).
import { MATCH_OPTIONS, route } from '../src/sw/routing.js';

/**
 * Service worker (BOUWPLAN fase 4): alleen eigen origin; /api, /mcp, OAuth en /.well-known
 * NOOIT uit de cache (sync, auth en sessiecookie raken altijd de echte server); app-shell en
 * gebouwde bestanden uit de cache, zodat de app offline (kelderzaal) meteen opent.
 */
const ORIGIN = 'https://krachttracker.rubestifter.workers.dev';
const req = (path: string, mode: RequestMode = 'no-cors', method = 'GET', origin = ORIGIN) => ({
  url: `${origin}${path}`,
  mode,
  method,
});

describe('service-worker-routering', () => {
  it.each([
    '/api/sync',
    '/api/auth/status',
    '/mcp',
    '/oauth/token',
    '/oauth/register',
    '/authorize?response_type=code',
    '/.well-known/oauth-authorization-server',
  ])('%s → network (nooit cache)', (path) => {
    expect(route(req(path, 'navigate'), ORIGIN)).toBe('network');
    expect(route(req(path), ORIGIN)).toBe('network');
  });

  it('navigatie naar de app → app-shell uit de cache', () => {
    expect(route(req('/', 'navigate'), ORIGIN)).toBe('shell');
    expect(route(req('/iets', 'navigate'), ORIGIN)).toBe('shell');
  });

  it('gebouwde bestanden → cache eerst', () => {
    expect(route(req('/assets/index-abc.js'), ORIGIN)).toBe('cache');
    expect(route(req('/manifest.webmanifest'), ORIGIN)).toBe('cache');
  });

  it('andere origin of geen GET → niet aanraken', () => {
    expect(route(req('/x', 'no-cors', 'GET', 'https://claude.ai'), ORIGIN)).toBe('ignore');
    expect(route(req('/assets/a.js', 'no-cors', 'POST'), ORIGIN)).toBe('ignore');
  });

  it('een pad dat alleen op /api lijkt, telt niet als /api', () => {
    expect(route(req('/apiary', 'navigate'), ORIGIN)).toBe('shell');
    expect(route(req('/mcpx', 'navigate'), ORIGIN)).toBe('shell');
  });
});

describe('opzoeken in de cache (regressie: offline lege pagina, 2026-11-19)', () => {
  it('negeert Vary: de server stuurt "Vary: Origin" en module-scripts komen met een Origin-header', () => {
    expect(MATCH_OPTIONS).toEqual({ ignoreVary: true });
  });
});
