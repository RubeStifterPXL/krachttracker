// Kern van het noodpad `npm run revoke-oauth`: trekt ALLE OAuth-toegangen in.
// Gedeeld door het CLI-script (wrangler) en de tests (KV-binding); MOET dezelfde
// KV-prefixen gebruiken als @cloudflare/workers-oauth-provider (zie storage-schema).
//
// - grant:<userId>:<grantId>  → de toestemming zelf, incl. de refresh tokens
// - token:<userId>:<grantId>:<id> → access tokens
// Clients (client:…) blijven staan: claude.ai moet alleen opnieuw toestemming vragen.

export const REVOKE_PREFIXES = /** @type {const} */ ({ grants: 'grant:', tokens: 'token:' });

/**
 * @param {{ list(prefix: string): Promise<string[]>, deleteMany(keys: string[]): Promise<void> }} store
 * @returns {Promise<{ grants: number, tokens: number }>}
 */
export async function revokeAllOAuth(store) {
  // Eerst de grants: zonder grant is ook een nog bestaand token waardeloos.
  const grants = await store.list(REVOKE_PREFIXES.grants);
  if (grants.length) await store.deleteMany(grants);
  const tokens = await store.list(REVOKE_PREFIXES.tokens);
  if (tokens.length) await store.deleteMany(tokens);
  return { grants: grants.length, tokens: tokens.length };
}
