import { appConfig } from '../config';

/**
 * Waar OAuth-codes naartoe mogen. Productie: ALLEEN de callback van claude.ai (exacte
 * string, geen extra pad of query). Loopback-redirects (testclient, MCP Inspector) alleen
 * als de app zelf op localhost draait.
 */
export const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

export function isAllowedRedirect(
  uri: string,
  env: { APP_ORIGIN?: string; RP_ID?: string },
): boolean {
  if (uri === CLAUDE_CALLBACK) return true;
  if (appConfig(env).rpID !== 'localhost') return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  return (
    url.protocol === 'http:' &&
    (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]')
  );
}
