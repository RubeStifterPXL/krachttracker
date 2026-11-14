/**
 * Sync-regels die client (IndexedDB) en server (D1) allebei toepassen.
 *
 * Elke gesyncte rij heeft:
 *  - `id`         client-UUID, de enige harde sleutel;
 *  - `updatedAt`  tijdstip van de laatste wijziging op de client (canoniek ISO-8601 UTC);
 *  - `deletedAt`  tombstone: gezet = verwijderd. Rijen worden nooit echt gewist.
 */
export interface Versioned {
  readonly updatedAt: string;
  readonly deletedAt: string | null;
}

/** Exact het formaat van `Date.prototype.toISOString()`: '2026-11-14T12:00:00.000Z'. */
export const CANONICAL_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Canonieke tijdstempels zijn lexicografisch sorteerbaar; daarom kan SQLite ze als
 * tekst vergelijken en hoeft de server niets te parsen.
 */
export function isCanonicalTimestamp(value: string): boolean {
  if (!CANONICAL_TIMESTAMP_RE.test(value)) return false;
  const t = Date.parse(value);
  return !Number.isNaN(t) && new Date(t).toISOString() === value;
}

/** Hoe ver een client-klok vóór mag lopen op de server voordat we een write weigeren. */
export const MAX_CLOCK_SKEW_MS = 10 * 60 * 1000;

/**
 * Last-write-wins: overschrijft `incoming` de bestaande versie?
 *  - nieuwere `updatedAt` wint; een oudere write wint nooit (ook niet van een tombstone);
 *  - bij gelijke `updatedAt` wint een tombstone van een levende rij;
 *  - verder blijft de bestaande versie staan (een herhaalde write is dus een no-op).
 *
 * Dezelfde regel staat in SQL in de Worker (`worker/src/db/upsert.ts`).
 */
export function incomingWins(incoming: Versioned, existing: Versioned): boolean {
  if (incoming.updatedAt !== existing.updatedAt) return incoming.updatedAt > existing.updatedAt;
  return incoming.deletedAt !== null && existing.deletedAt === null;
}

export function isDeleted(row: Versioned): boolean {
  return row.deletedAt !== null;
}
