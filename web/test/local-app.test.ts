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
  /**
   * Deterministisch, zonder wandklok: de sync-ronde zit vast in een fetch (of body) die pas
   * opengaat NADAT saveRows klaar is. Wacht saveRows op de sync, dan resolvet saveRows nooit
   * en faalt de test op zijn time-out (alleen vangnet, geen gemeten grens).
   */
  for (const variant of ['fetch', 'body'] as const) {
    it(
      `sync hangt (${variant}) → write klaar terwijl de sync nog openstaat, staat na herladen in Dexie`,
      { timeout: 2_000 },
      async () => {
        const dbName = name();
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        let fetchStarted = false;
        let syncSettled = false;
        const fetchFn = (async () => {
          fetchStarted = true;
          if (variant === 'fetch') {
            await gate;
            throw new TypeError('Failed to fetch');
          }
          return new Response(
            new ReadableStream({
              async pull(c) {
                await gate;
                c.error(new TypeError('network'));
              },
            }),
            { status: 200 },
          );
        }) as typeof fetch;
        const a = createLocalApp({
          open: () => openLocalDb(dbName),
          fetch: fetchFn,
          nowMs: () => Date.parse('2026-11-19T09:00:00.000Z'),
          setTimer: () => 0,
          clearTimer: () => {},
          onResult: () => (syncSettled = true),
        });
        a.startLoop();
        a.trigger();
        await a.getDb();
        while (!fetchStarted) await new Promise((r) => setTimeout(r, 0));

        await a.stampNow();
        await a.saveRows([bw('s1')]);
        await a.saveRows([bw('s2')]);
        expect(syncSettled).toBe(false); // de sync-ronde staat nog open

        const reopened = await openLocalDb(dbName); // "herladen"
        expect(await reopened.table('bodyweight').get('s2')).toBeTruthy();
        expect((await readOutbox(reopened)).map((e) => e.row.id).sort()).toEqual(['s1', 's2']);
        release();
      },
    );
  }

  it('openen mislukt één keer → de volgende write probeert opnieuw en lukt', async () => {
    const dbName = name();
    let attempts = 0;
    const a = app(
      async () => {
        if (++attempts === 1) throw new Error('UnknownError (eenmalig)');
        return openLocalDb(dbName);
      },
      never as typeof fetch,
    );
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
    const a = app(() => openLocalDb(dbName), (() => {
      throw new Error('fetch kapot');
    }) as typeof fetch);
    a.startLoop();
    await a.saveRows([bw('s1')]);
    expect(await (await openLocalDb(dbName)).table('bodyweight').get('s1')).toBeTruthy();
  });

  it('mislukte open → precies één melding "open" met de foutnaam', async () => {
    const seen: [string, string][] = [];
    const a = createLocalApp({
      open: async () => {
        throw Object.assign(new Error('Internal error opening backing store'), {
          name: 'UnknownError',
        });
      },
      fetch: never as typeof fetch,
      nowMs: () => 0,
      setTimer: () => 0,
      clearTimer: () => {},
      onLocalError: (op, e) => seen.push([op, (e as Error).name]),
    });
    await expect(a.saveRows([bw('s1')])).rejects.toThrow('backing store');
    expect(seen).toEqual([['open', 'UnknownError']]);
  });

  it('mislukte lokale write → melding "write" met de foutnaam', async () => {
    const dbName = name();
    const seen: [string, string][] = [];
    const a = createLocalApp({
      open: () => openLocalDb(dbName),
      fetch: never as typeof fetch,
      nowMs: () => 0,
      setTimer: () => 0,
      clearTimer: () => {},
      onLocalError: (op, e) => seen.push([op, (e as Error).name]),
    });
    (await a.getDb()).close(); // expliciet gesloten = Dexie heropent niet vanzelf
    await expect(a.saveRows([bw('s1')])).rejects.toThrow();
    expect(seen).toEqual([['write', 'DatabaseClosedError']]);
  });
});
