// Routering van de service worker. Plain JavaScript zonder imports: web/sw-plugin.ts plakt
// dit bestand letterlijk in sw.js (zonder "export"), en de tests importeren het rechtstreeks.

/** Paden die altijd naar de echte server gaan: sync, auth, MCP, OAuth. Nooit uit de cache. */
const NETWORK_ONLY = ['/api', '/mcp', '/oauth', '/authorize', '/.well-known'];

/**
 * @param {{ url: string, mode: string, method: string }} request
 * @param {string} origin  Origin van de app zelf (self.location.origin)
 * @returns {'ignore' | 'network' | 'shell' | 'cache'}
 */
export function route(request, origin) {
  const url = new URL(request.url);
  if (url.origin !== origin || request.method !== 'GET') return 'ignore';
  const path = url.pathname;
  if (NETWORK_ONLY.some((p) => path === p || path.startsWith(`${p}/`))) return 'network';
  if (request.mode === 'navigate') return 'shell';
  return 'cache';
}

/**
 * Opties voor cache.match. De assetserver stuurt "Vary: Origin" mee, en module-scripts worden
 * MET een Origin-header opgevraagd, terwijl install() ze zonder opsloeg: zonder ignoreVary
 * vindt de SW ze offline niet (lege pagina). Veilig: alleen eigen, gehashte buildbestanden.
 */
export const MATCH_OPTIONS = { ignoreVary: true };
