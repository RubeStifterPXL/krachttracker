import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

/**
 * Connector-toegang is SCHUIVEND (beslissing Rube 2026-12-18): elke refresh zet de vervaldatum
 * op 30 dagen na dat gebruik (refreshTokenIdleTTL), en zelf geregistreerde clients (claude.ai,
 * DCR) vervallen niet meer na een vaste 90 dagen. Zonder opruimen zouden ongebruikte
 * registraties dan blijven staan; dat doet de wekelijkse cron met deze regel.
 */
export const CONNECTOR_IDLE_DAYS = 30;
/** Een client zonder levende toegang wordt pas na zoveel dagen sinds registratie gewist. */
export const CLIENT_UNUSED_DAYS = 90;
export const USER_ID = 'rube';

const DAY_S = 24 * 60 * 60;

interface ClientLike {
  readonly clientId: string;
  /** Unix-tijd in seconden. */
  readonly registrationDate?: number | undefined;
}
interface GrantLike {
  readonly clientId: string;
  /** Unix-tijd in seconden; ontbreekt = vervalt niet. */
  readonly expiresAt?: number | undefined;
}

/**
 * Clients die weg mogen: geregistreerd meer dan 90 dagen geleden (of onbekend wanneer) en
 * zonder levende toegang (grant die nog niet verlopen is). Een client die je gebruikt, heeft
 * altijd een levende grant en blijft dus staan.
 */
export function clientsToPrune(
  clients: readonly ClientLike[],
  grants: readonly GrantLike[],
  nowMs: number,
): string[] {
  const now = Math.floor(nowMs / 1000);
  const live = new Set(
    grants.filter((g) => g.expiresAt === undefined || g.expiresAt > now).map((g) => g.clientId),
  );
  return clients
    .filter((c) => (c.registrationDate ?? 0) < now - CLIENT_UNUSED_DAYS * DAY_S)
    .filter((c) => !live.has(c.clientId))
    .map((c) => c.clientId);
}

async function listAll<T>(
  page: (cursor?: string) => Promise<{ items: T[]; cursor?: string }>,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const result = await page(cursor);
    items.push(...result.items);
    cursor = result.cursor;
  } while (cursor);
  return items;
}

/** Wist ongebruikte clients (zie clientsToPrune). Geeft het aantal terug, nooit id's in logs. */
export async function pruneUnusedClients(oauth: OAuthHelpers, nowMs: number): Promise<number> {
  const [clients, grants] = await Promise.all([
    listAll((cursor) => oauth.listClients(cursor ? { cursor } : {})),
    listAll((cursor) => oauth.listUserGrants(USER_ID, cursor ? { cursor } : {})),
  ]);
  const prune = clientsToPrune(clients, grants, nowMs);
  for (const id of prune) await oauth.deleteClient(id);
  return prune.length;
}
