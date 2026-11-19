import {
  ENTITY_NAMES,
  incomingWins,
  type EntityName,
  type OutboxEntry,
  type OutboxRow,
  type SyncFailure,
} from '@fit/core';
import { Dexie, type Table } from 'dexie';

/**
 * Lokale opslag van de PWA (IndexedDB via Dexie). Offline-first: de app leest en schrijft
 * ALTIJD lokaal; de sync-motor (sync.ts) brengt de outbox naar de server en de pull terug.
 *
 * - Eén tabel per gesyncte entiteit, met exact de rijvormen van /core (sleutel = client-UUID).
 * - outbox: wat nog naar de server moet; één entry per rij (nieuwste versie wint).
 * - failures: door de server geweigerde rijen ("validation"); zichtbaar tot de gebruiker ze
 *   zelf wegklikt (CLAUDE.md).
 * - meta: pull-cursor en klokverschil (clockOffsetMs).
 */
export type LocalDb = Dexie;

interface Keyed<T> {
  readonly key: string;
  readonly value?: T;
}
type OutboxRecord = OutboxEntry & { readonly key: string };
type FailureRecord = SyncFailure & { readonly key: string };

export const keyOf = (e: { entity: EntityName; row: { id: string } }) => `${e.entity}:${e.row.id}`;

export async function openLocalDb(name = 'krachttracker'): Promise<LocalDb> {
  const db = new Dexie(name);
  db.version(1).stores({
    ...Object.fromEntries(ENTITY_NAMES.map((e) => [e, 'id'])),
    outbox: 'key',
    failures: 'key',
    meta: 'key',
  });
  await db.open();
  return db;
}

const entityTables = (db: LocalDb) => ENTITY_NAMES.map((e) => db.table(e));
const outbox = (db: LocalDb): Table<OutboxRecord, string> => db.table('outbox');
const failures = (db: LocalDb): Table<FailureRecord, string> => db.table('failures');
const meta = (db: LocalDb): Table<Keyed<number>, string> => db.table('meta');

/** Lokale bewerking(en): rij + outbox-entry in één transactie. Tijd = syncedNow (aanroeper). */
export async function writeRows(db: LocalDb, entries: readonly OutboxEntry[]): Promise<void> {
  await db.transaction('rw', [...entityTables(db), outbox(db)], async () => {
    for (const e of entries) {
      await db.table(e.entity).put(e.row);
      await outbox(db).put({ ...e, key: keyOf(e) });
    }
  });
}

/** Rijen van de server samenvoegen met last-write-wins (zelfde regel als de server). */
export async function mergePulled(
  db: LocalDb,
  changes: Partial<Record<EntityName, readonly OutboxRow[]>>,
): Promise<void> {
  await db.transaction('rw', entityTables(db), async () => {
    for (const entity of ENTITY_NAMES) {
      const table = db.table<OutboxRow, string>(entity);
      for (const row of changes[entity] ?? []) {
        const existing = await table.get(row.id);
        if (!existing || incomingWins(row, existing)) await table.put(row);
      }
    }
  });
}

export async function readOutbox(db: LocalDb): Promise<OutboxEntry[]> {
  return (await outbox(db).toArray()).map(({ entity, row }) => ({ entity, row }));
}

/** Volledige nieuwe outbox (uit planAfterSync) + gecorrigeerde rijen, atomair. */
export async function replaceOutbox(
  db: LocalDb,
  queue: readonly OutboxEntry[],
  corrected: readonly OutboxEntry[] = [],
): Promise<void> {
  await db.transaction('rw', [...entityTables(db), outbox(db)], async () => {
    for (const e of corrected) await db.table(e.entity).put(e.row);
    await outbox(db).clear();
    await outbox(db).bulkPut(queue.map((e) => ({ ...e, key: keyOf(e) })));
  });
}

/** Alle lokale rijen als outbox-entries: bij fullResync gaat alles opnieuw naar de server. */
export async function allLocalEntries(db: LocalDb): Promise<OutboxEntry[]> {
  const out: OutboxEntry[] = [];
  for (const entity of ENTITY_NAMES) {
    for (const row of await db.table<OutboxRow, string>(entity).toArray())
      out.push({ entity, row });
  }
  return out;
}

export async function listFailures(db: LocalDb): Promise<SyncFailure[]> {
  return (await failures(db).toArray()).map(({ entry, issues }) => ({ entry, issues }));
}

export async function replaceFailures(db: LocalDb, list: readonly SyncFailure[]): Promise<void> {
  await db.transaction('rw', failures(db), async () => {
    await failures(db).clear();
    await failures(db).bulkPut(list.map((f) => ({ ...f, key: keyOf(f.entry) })));
  });
}

/** Alleen de gebruiker haalt een fout weg (nooit stil). */
export async function dismissFailure(db: LocalDb, entry: OutboxEntry): Promise<void> {
  await failures(db).delete(keyOf(entry));
}

export interface SyncMeta {
  readonly cursor: number;
  readonly clockOffsetMs: number;
}

export async function getMeta(db: LocalDb): Promise<SyncMeta> {
  const [cursor, clockOffsetMs] = await Promise.all([
    meta(db).get('cursor'),
    meta(db).get('clockOffsetMs'),
  ]);
  return { cursor: cursor?.value ?? 0, clockOffsetMs: clockOffsetMs?.value ?? 0 };
}

export async function setMeta(db: LocalDb, values: Partial<SyncMeta>): Promise<void> {
  await meta(db).bulkPut(Object.entries(values).map(([key, value]) => ({ key, value })));
}

/**
 * Lopende training (alleen lokaal, niet gesynct): overleeft het sluiten van de app. Sets
 * worden bij "Set klaar" meteen opgeslagen; "Training afronden" wist alleen deze markering.
 */
export async function getActiveSessionId(db: LocalDb): Promise<string | null> {
  const row = await db
    .table<{ key: string; value: string | null }, string>('meta')
    .get('activeSessionId');
  return row?.value ?? null;
}

export async function setActiveSessionId(db: LocalDb, id: string | null): Promise<void> {
  await db.table('meta').put({ key: 'activeSessionId', value: id });
}
