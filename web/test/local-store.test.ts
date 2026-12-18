import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  allLocalEntries,
  dismissFailure,
  getActiveSessionId,
  setActiveSessionId,
  getMeta,
  listFailures,
  mergePulled,
  openLocalDb,
  readOutbox,
  replaceFailures,
  writeRows,
} from '../src/data/store';

/**
 * Lokale opslag (fase 4a, stap 1): IndexedDB via Dexie. Dezelfde rijvormen als /core, plus
 * een outbox (wat nog naar de server moet), een zichtbare foutenlijst en meta (cursor,
 * klokverschil). Alles wat de app schrijft gaat in één transactie naar tabel + outbox.
 */
let n = 0;
const fresh = () => openLocalDb(`kt-test-${++n}-${Date.now()}`);
const T = (m: number) => new Date(Date.UTC(2026, 10, 19, 8, m)).toISOString();
const bw = (id: string, updatedAt: string, kg = 82, deletedAt: string | null = null) => ({
  id,
  date: '2026-11-19',
  kg,
  updatedAt,
  deletedAt,
});

describe('lokale opslag', () => {
  it('een write zet de rij én een outbox-entry, in één transactie', async () => {
    const db = await fresh();
    await writeRows(db, [{ entity: 'bodyweight', row: bw('a', T(1)) }]);
    expect(await db.table('bodyweight').get('a')).toMatchObject({ kg: 82 });
    expect((await readOutbox(db)).map((e) => [e.entity, e.row.id])).toEqual([['bodyweight', 'a']]);
  });

  it('opnieuw bewerken vervangt de outbox-entry (één per rij, nieuwste versie)', async () => {
    const db = await fresh();
    await writeRows(db, [{ entity: 'bodyweight', row: bw('a', T(1), 82) }]);
    await writeRows(db, [{ entity: 'bodyweight', row: bw('a', T(2), 81.5) }]);
    const outbox = await readOutbox(db);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.row).toMatchObject({ kg: 81.5, updatedAt: T(2) });
  });

  it('pull samenvoegen met last-write-wins: nieuwer wint, ouder nooit, tombstone bij gelijke tijd', async () => {
    const db = await fresh();
    await writeRows(db, [
      { entity: 'bodyweight', row: bw('lokaal-nieuwer', T(5), 80) },
      { entity: 'bodyweight', row: bw('server-nieuwer', T(1), 80) },
      { entity: 'bodyweight', row: bw('gelijk', T(3), 80) },
    ]);
    await mergePulled(db, {
      bodyweight: [
        bw('lokaal-nieuwer', T(4), 99),
        bw('server-nieuwer', T(2), 99),
        bw('gelijk', T(3), 80, T(3)),
        bw('alleen-server', T(1), 70),
      ],
    });
    const get = (id: string) => db.table('bodyweight').get(id);
    expect((await get('lokaal-nieuwer'))?.kg).toBe(80);
    expect((await get('server-nieuwer'))?.kg).toBe(99);
    expect((await get('gelijk'))?.deletedAt).toBe(T(3));
    expect((await get('alleen-server'))?.kg).toBe(70);
  });

  it('een pull raakt de outbox niet (onverzonden bewerkingen blijven staan)', async () => {
    const db = await fresh();
    await writeRows(db, [{ entity: 'bodyweight', row: bw('a', T(5)) }]);
    await mergePulled(db, { bodyweight: [bw('a', T(6), 70)] });
    expect(await readOutbox(db)).toHaveLength(1);
  });

  it('meta: cursor en klokverschil zijn standaard 0 en blijven bewaard', async () => {
    const name = `kt-meta-${Date.now()}`;
    const db = await openLocalDb(name);
    expect(await getMeta(db)).toEqual({ cursor: 0, clockOffsetMs: 0 });
    await db.table('meta').put({ key: 'cursor', value: 7 });
    db.close();
    expect(await getMeta(await openLocalDb(name))).toMatchObject({ cursor: 7 });
  });

  it('alle lokale rijen als outbox-entries (voor fullResync)', async () => {
    const db = await fresh();
    await mergePulled(db, {
      bodyweight: [bw('x', T(1))],
      exercises: [
        {
          id: 'e1',
          name: 'Bench press (barbell)',
          incrementKg: 2.5,
          setCount: 2,
          defaultRange: { min: 6, max: 10 },
          sameRangeForAllSets: true,
          setRanges: {},
          startWeightKg: null,
          primaryMuscles: ['borst'],
          secondaryMuscles: [],
          updatedAt: T(1),
          deletedAt: null,
        },
      ],
    });
    const all = await allLocalEntries(db);
    expect(all.map((e) => `${e.entity}:${e.row.id}`).sort()).toEqual([
      'bodyweight:x',
      'exercises:e1',
    ]);
  });

  it('foutenlijst: blijft staan tot de gebruiker ze zelf wegklikt', async () => {
    const db = await fresh();
    const entry = { entity: 'bodyweight' as const, row: bw('fout', T(1), -5) };
    await replaceFailures(db, [
      { entry, issues: [{ path: 'kg', code: 'weight_invalid', message: 'x' }] },
    ]);
    expect(await listFailures(db)).toHaveLength(1);
    await dismissFailure(db, entry);
    expect(await listFailures(db)).toEqual([]);
  });
});

describe('lopende training', () => {
  it('blijft bewaard na opnieuw openen tot ze afgerond wordt', async () => {
    const name = `kt-active-${Date.now()}`;
    const db = await openLocalDb(name);
    expect(await getActiveSessionId(db)).toBeNull();
    await setActiveSessionId(db, 'sess-1');
    db.close();
    const again = await openLocalDb(name);
    expect(await getActiveSessionId(again)).toBe('sess-1');
    await setActiveSessionId(again, null);
    expect(await getActiveSessionId(again)).toBeNull();
    expect(await getMeta(again)).toEqual({ cursor: 0, clockOffsetMs: 0 });
  });
});
