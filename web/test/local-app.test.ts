import 'fake-indexeddb/auto';
import { forceCloseDatabase } from 'fake-indexeddb';
import type { OutboxEntry } from '@fit/core';
import { describe, expect, it } from 'vitest';
import { createLocalApp } from '../src/data/local-app';
import { openLocalDb, readOutbox, type LocalDb } from '../src/data/store';

/**
 * Harde regel (CLAUDE.md, 2026-11-19): een lokale write wacht NOOIT op het netwerk of op een
 * lopende sync. "Set klaar" moet ook lukken als /api/sync eindeloos hangt (half verbonden
 * gsm-netwerk), en een eenmalig mislukte of weggevallen IndexedDB-verbinding mag de app niet
 * voor de rest van de sessie lamleggen.
 */
let n = 0;
const name = () => `kt-local-${++n}-${Date.now()}`;
const never = () => new Promise<never>(() => {});
const bw = (id: string): OutboxEntry => ({
  entity: 'bodyweight',
  row: { id, date: '2026-11-19', kg: 82, updatedAt: '2026-11-19T09:00:00.000Z', deletedAt: null },
});

function app(open: () => Promise<LocalDb>, fetchFn: typeof fetch) {
  return createLocalApp({
    open,
    fetch: fetchFn,
    nowMs: () => Date.parse('2026-11-19T09:00:00.000Z'),
    setTimer: () => 0,
    clearTimer: () => {},
  });
}

describe('lokale writes zijn onafhankelijk van sync en netwerk', () => {
  it('sync hangt eindeloos → saveRows + stampNow binnen 100 ms, set staat na herladen in Dexie', async () => {
    const dbName = name();
    let fetchCalls = 0;
    const a = app(
      () => openLocalDb(dbName),
      (() => {
        fetchCalls++;
        return never();
      }) as typeof fetch,
    );
    a.startLoop();
    a.trigger(); // een ronde die nooit eindigt
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchCalls).toBe(1);

    const t0 = performance.now();
    await a.stampNow();
    await a.saveRows([bw('s1')]);
    await a.saveRows([bw('s2')]);
    expect(performance.now() - t0).toBeLessThan(100);

    // "Herladen": een nieuwe verbinding met dezelfde database.
    const reopened = await openLocalDb(dbName);
    expect(await reopened.table('bodyweight').get('s2')).toBeTruthy();
    expect((await readOutbox(reopened)).map((e) => e.row.id).sort()).toEqual(['s1', 's2']);
  });

  it('ook als het antwoord-lichaam (res.json) eindeloos hangt', async () => {
    const dbName = name();
    const a = app(
      () => openLocalDb(dbName),
      (async () =>
        new Response(new ReadableStream({ start() {} }), { status: 200 })) as typeof fetch,
    );
    a.startLoop();
    a.trigger();
    await new Promise((r) => setTimeout(r, 20));
    const t0 = performance.now();
    await a.saveRows([bw('s1')]);
    expect(performance.now() - t0).toBeLessThan(100);
    expect(await (await openLocalDb(dbName)).table('bodyweight').get('s1')).toBeTruthy();
  });

  it('openen mislukt één keer → de volgende write probeert opnieuw en lukt', async () => {
    const dbName = name();
    let attempts = 0;
    const a = app(async () => {
      if (++attempts === 1) throw new Error('UnknownError (eenmalig)');
      return openLocalDb(dbName);
    }, never as typeof fetch);
    await expect(a.saveRows([bw('s1')])).rejects.toThrow('eenmalig');
    await a.saveRows([bw('s2')]);
    expect(await (await openLocalDb(dbName)).table('bodyweight').get('s2')).toBeTruthy();
  });

  it('browser sluit de verbinding (gsm op de achtergrond) → volgende write komt toch aan', async () => {
    const dbName = name();
    const a = app(() => openLocalDb(dbName), never as typeof fetch);
    await a.saveRows([bw('s1')]);
    // Type van fake-indexeddb klopt niet (verwacht de klasse); runtime = de verbinding.
    forceCloseDatabase((await a.getDb()).backendDB() as never);
    await a.saveRows([bw('s2')]);
    expect(await (await openLocalDb(dbName)).table('bodyweight').get('s2')).toBeTruthy();
  });

  it('een sync die faalt of gooit, laat saveRows nooit falen', async () => {
    const dbName = name();
    const a = app(
      () => openLocalDb(dbName),
      (() => {
        throw new Error('fetch kapot');
      }) as typeof fetch,
    );
    a.startLoop();
    await a.saveRows([bw('s1')]);
    expect(await (await openLocalDb(dbName)).table('bodyweight').get('s1')).toBeTruthy();
  });
});
