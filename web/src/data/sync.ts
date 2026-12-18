import {
  ENTITY_NAMES,
  incomingWins,
  planAfterSync,
  syncedNow,
  type EntityName,
  type OutboxEntry,
  type OutboxRow,
  type SyncFailure,
  type SyncOutcome,
} from '@fit/core';
import { getMeta, keyOf, readOutbox, type LocalDb } from './store';

/**
 * Sync-motor: één ronde = outbox pushen + pull, in één POST /api/sync. Het antwoord wordt in
 * ÉÉN Dexie-transactie verwerkt (huidige outbox lezen → planAfterSync → alles terugschrijven),
 * zodat een set die tijdens het verzoek gelogd werd nooit verloren gaat.
 */
export interface SyncDeps {
  readonly db: LocalDb;
  readonly fetch: typeof fetch;
  /** Lokale klok (ms); in tests vast. */
  readonly nowMs: () => number;
}

export type SyncResult =
  | {
      readonly ok: true;
      readonly pushed: number;
      readonly pulled: number;
      readonly failures: number;
      readonly fullResync: boolean;
      /** Er staat nog iets in de outbox dat meteen opnieuw mag (clock-correctie, fullResync). */
      readonly needsMore: boolean;
    }
  | { readonly ok: false; readonly reason: 'offline' }
  | { readonly ok: false; readonly reason: 'unauthorized' | 'server'; readonly status: number };

interface SyncResponseBody extends SyncOutcome {
  readonly cursor: number;
  readonly changes: Partial<Record<EntityName, OutboxRow[]>>;
}

/** Tijdstempel voor elke nieuwe write: lokale klok + laatst gemeten klokverschil. */
export async function nowIso(db: LocalDb, nowMs: number): Promise<string> {
  return syncedNow(nowMs, (await getMeta(db)).clockOffsetMs);
}

export async function syncOnce({ db, fetch: fetchFn, nowMs }: SyncDeps): Promise<SyncResult> {
  const sent = await readOutbox(db);
  const { cursor } = await getMeta(db);
  const changes: Partial<Record<EntityName, OutboxRow[]>> = {};
  for (const e of sent) (changes[e.entity] ??= []).push(e.row);

  let res: Response;
  try {
    res = await fetchFn('/api/sync', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ since: cursor, changes }),
    });
  } catch {
    return { ok: false, reason: 'offline' };
  }
  if (res.status === 401) return { ok: false, reason: 'unauthorized', status: 401 };
  if (!res.ok) return { ok: false, reason: 'server', status: res.status };
  const body = (await res.json()) as SyncResponseBody;
  const clientNow = new Date(nowMs()).toISOString();

  const tables = ENTITY_NAMES.map((e) => db.table<OutboxRow, string>(e));
  const outbox = db.table<OutboxEntry & { key: string }, string>('outbox');
  const failures = db.table<SyncFailure & { key: string }, string>('failures');
  const meta = db.table<{ key: string; value: number }, string>('meta');

  return db.transaction('rw', [...tables, outbox, failures, meta], async () => {
    const queue = (await outbox.toArray()).map(({ entity, row }) => ({ entity, row }));
    const localRows: OutboxEntry[] = [];
    if (body.fullResync) {
      for (const entity of ENTITY_NAMES) {
        for (const row of await db.table<OutboxRow, string>(entity).toArray()) {
          localRows.push({ entity, row });
        }
      }
    }
    const existing = (await failures.toArray()).map(({ entry, issues }) => ({ entry, issues }));
    const plan = planAfterSync({
      queue,
      sent,
      outcome: body,
      localRows,
      clientNow,
      failures: existing,
    });

    for (const e of plan.corrected) await db.table(e.entity).put(e.row);
    await outbox.clear();
    await outbox.bulkPut(plan.queue.map((e) => ({ ...e, key: keyOf(e) })));
    await failures.clear();
    await failures.bulkPut(plan.failures.map((f) => ({ ...f, key: keyOf(f.entry) })));

    let pulled = 0;
    for (const entity of ENTITY_NAMES) {
      const table = db.table<OutboxRow, string>(entity);
      for (const row of body.changes[entity] ?? []) {
        const current = await table.get(row.id);
        if (!current || incomingWins(row, current)) {
          await table.put(row);
          pulled++;
        }
      }
    }
    await meta.bulkPut([
      { key: 'cursor', value: body.cursor },
      { key: 'clockOffsetMs', value: plan.clockOffsetMs },
    ]);

    return {
      ok: true as const,
      pushed: sent.length,
      pulled,
      failures: plan.failures.length,
      fullResync: body.fullResync,
      needsMore: plan.queue.length > 0 && (body.fullResync || plan.corrected.length > 0),
    };
  });
}

/** Wachttijd vóór de volgende poging na `attempt` mislukte rondes: 5 s, 10 s, … max. 5 min. */
export function nextRetryDelayMs(attempt: number): number {
  return Math.min(5_000 * 2 ** attempt, 300_000);
}
