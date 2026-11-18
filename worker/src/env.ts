export interface Env {
  DB: D1Database;
  BACKUPS: R2Bucket;
  ASSETS: Fetcher;
  /** Origin van de app, bv. 'http://localhost:5180' (zie src/config.ts). */
  APP_ORIGIN: string;
  /** WebAuthn relying-party-ID, bv. 'localhost'. */
  RP_ID: string;
}
