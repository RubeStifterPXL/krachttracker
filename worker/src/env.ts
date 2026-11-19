import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  /** Opslag van de OAuth-provider (clients, grants, tokens; alleen gehasht). */
  OAUTH_KV: KVNamespace;
  /** Door de OAuthProvider ingevuld voor de defaultHandler (/authorize). */
  OAUTH_PROVIDER: OAuthHelpers;
  DB: D1Database;
  /** Wekelijkse JSON-export, laatste 8 versies (fase 7). Geen R2: gratis zonder kaart. */
  BACKUP_KV: KVNamespace;
  ASSETS: Fetcher;
  /** Origin van de app, bv. 'http://localhost:5180' (zie src/config.ts). */
  APP_ORIGIN: string;
  /** WebAuthn relying-party-ID, bv. 'localhost'. */
  RP_ID: string;
}
