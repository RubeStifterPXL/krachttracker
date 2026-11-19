import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { isCanonicalTimestamp, planAfterSync, syncedNow, type OutboxEntry } from '@fit/core';
import {
  BENCH,
  benchTargets,
  call,
  SEEDED_EXERCISES,
  sessionRow,
  setRow,
  storedSet,
  sync,
  T,
} from './helpers';

const S = sessionRow('sessie-1', '2026-01-05T17:00:00.000Z');

describe('sync: basis', () => {
  it('eerste pull geeft de seed-oefeningen en een cursor', async () => {
    const r = await sync({}, 0);
    expect(r.changes.exercises).toHaveLength(SEEDED_EXERCISES);
    expect(r.cursor).toBe(3); // seed (1) + namen (2) + stapgrootte (3)
    expect(r.fullResync).toBe(false);
    expect(r.changes.exercises.find((e) => e.id === BENCH)).toMatchObject({
      name: 'Bench press (barbell)',
      incrementKg: 2.5,
      defaultRange: { min: 6, max: 10 },
      sameRangeForAllSets: true,
      setRanges: {},
      deletedAt: null,
    });
  });

  it('push wordt overgenomen; een pull vanaf de oude cursor geeft alleen de nieuwe rijen', async () => {
    const first = await sync({}, 0);
    const r = await sync(
      { sessions: [S], sets: [setRow({ id: 'a', sessionId: S.id, weightKg: 30, reps: 11 })] },
      first.cursor,
    );
    expect(r.results.sets).toEqual({ applied: ['a'], ignored: [] });
    expect(r.results.sessions).toEqual({ applied: [S.id], ignored: [] });
    expect(r.cursor).toBe(first.cursor + 1);
    expect(r.changes.exercises).toEqual([]);
    expect(r.changes.sets.map((s) => s.id)).toEqual(['a']);
    expect(r.changes.sets[0]).toMatchObject({ isWarmup: false, range: { min: 6, max: 10 } });
    expect(await benchTargets()).toEqual([32.5, null]);
  });

  it('dubbele sync: de herhaalde push wordt genegeerd en verandert niets', async () => {
    const push = {
      sessions: [S],
      sets: [
        setRow({ id: 'a', sessionId: S.id, weightKg: 30, reps: 11 }),
        setRow({ id: 'b', sessionId: S.id, setNumber: 2, weightKg: 30, reps: 8 }),
      ],
    };
    await sync(push);
    const before = await sync({}, 0);
    const again = await sync(push);

    expect(again.results.sets).toEqual({ applied: [], ignored: ['a', 'b'] });
    expect(again.results.sessions).toEqual({ applied: [], ignored: [S.id] });
    const after = await sync({}, 0);
    expect(after.changes).toEqual(before.changes);
    expect(await benchTargets()).toEqual([32.5, 30]);
  });

  it('dezelfde id twee keer in één push: de nieuwste versie wint', async () => {
    const r = await sync({
      sessions: [S],
      sets: [
        setRow({ id: 'a', sessionId: S.id, reps: 11, updatedAt: T(5) }),
        setRow({ id: 'a', sessionId: S.id, reps: 8, updatedAt: T(1) }),
      ],
    });
    expect(r.results.sets?.applied).toEqual(['a']);
    expect((await storedSet('a'))?.reps).toBe(11);
  });
});

describe('sync: tombstones en last-write-wins', () => {
  const v1 = setRow({ id: 'oud', sessionId: S.id, weightKg: 30, reps: 8, updatedAt: T(1) });
  const tombstone = { ...v1, updatedAt: T(2), deletedAt: T(2) };
  const replacement = setRow({
    id: 'nieuw',
    sessionId: S.id,
    weightKg: 32.5,
    reps: 11,
    updatedAt: T(3),
  });

  it('delete + nieuwe set op hetzelfde slot, in omgekeerde sync-volgorde', async () => {
    // Normale volgorde zou zijn: v1, tombstone, replacement. Hier komt alles omgekeerd binnen.
    await sync({ sessions: [S], sets: [replacement] });
    expect(await benchTargets()).toEqual([35, null]);

    const r1 = await sync({ sets: [tombstone] });
    expect(r1.results.sets?.applied).toEqual(['oud']); // tombstone voor een nog onbekende id
    expect(await benchTargets()).toEqual([35, null]);

    const r2 = await sync({ sets: [v1] }); // de oorspronkelijke set, als laatste
    expect(r2.results.sets).toEqual({ applied: [], ignored: ['oud'] });
    expect((await storedSet('oud'))?.deletedAt).toBe(T(2));
    expect(await benchTargets()).toEqual([35, null]);
  });

  it('delete + nieuwe set op hetzelfde slot, alles in één push', async () => {
    await sync({ sessions: [S], sets: [replacement, v1, tombstone] });
    expect(await benchTargets()).toEqual([35, null]);
    // Geen UNIQUE op het slot: beide rijen bestaan, alleen de levende telt.
    const stored = (await sync({}, 0)).changes.sets.map((s) => [s.id, s.deletedAt]);
    expect(stored.sort()).toEqual([
      ['nieuw', null],
      ['oud', T(2)],
    ]);
  });

  it('oude retry ná de delete brengt de set niet terug', async () => {
    await sync({ sessions: [S], sets: [v1] });
    expect(await benchTargets()).toEqual([30, null]);
    await sync({ sets: [tombstone] });
    expect(await benchTargets()).toEqual([null, null]);

    for (let i = 0; i < 3; i++) {
      const retry = await sync({ sets: [v1] });
      expect(retry.results.sets).toEqual({ applied: [], ignored: ['oud'] });
    }
    expect((await storedSet('oud'))?.deletedAt).toBe(T(2));
    expect(await benchTargets()).toEqual([null, null]);
  });

  it('een oudere tombstone overschrijft geen nieuwere bewerking', async () => {
    await sync({ sessions: [S], sets: [{ ...v1, reps: 11, updatedAt: T(9) }] });
    const r = await sync({ sets: [tombstone] }); // tombstone T(2) < bewerking T(9)
    expect(r.results.sets?.ignored).toEqual(['oud']);
    expect((await storedSet('oud'))?.deletedAt).toBeNull();
  });

  it('een nieuwere bewerking herstelt een verwijderde set', async () => {
    await sync({ sessions: [S], sets: [v1, tombstone] });
    await sync({ sets: [{ ...v1, reps: 9, updatedAt: T(5), deletedAt: null }] });
    expect(await storedSet('oud')).toMatchObject({ reps: 9, deletedAt: null });
  });

  it('gelijke updated_at: de tombstone wint, in beide volgordes', async () => {
    const edit = { ...v1, reps: 12, updatedAt: T(2) };
    await sync({ sessions: [S], sets: [edit] });
    await sync({ sets: [tombstone] });
    expect((await storedSet('oud'))?.deletedAt).toBe(T(2));

    await sync({ sets: [edit] }); // en nog eens de levende versie met dezelfde tijd
    expect((await storedSet('oud'))?.deletedAt).toBe(T(2));
  });

  it('een verwijderde sessie: haar sets tellen niet meer mee', async () => {
    await sync({ sessions: [S], sets: [setRow({ id: 'a', sessionId: S.id, reps: 11 })] });
    expect(await benchTargets()).toEqual([32.5, null]);
    await sync({ sessions: [{ ...S, updatedAt: T(30), deletedAt: T(30) }] });
    expect(await benchTargets()).toEqual([null, null]);
  });

  it('pull geeft tombstones door aan andere toestellen', async () => {
    const start = await sync({ sessions: [S], sets: [v1] });
    const r = await sync({ sets: [tombstone] }, start.cursor);
    expect(r.changes.sets).toEqual([expect.objectContaining({ id: 'oud', deletedAt: T(2) })]);
  });
});

describe('sync: werkset → opwarmset met hernummering', () => {
  // Gelogd: S1 20×12 (was eigenlijk opwarmen) en S2 30×8. Achteraf: S1 → W1, S2 → S1.
  const s1 = setRow({
    id: 'x',
    sessionId: S.id,
    setNumber: 1,
    weightKg: 20,
    reps: 12,
    updatedAt: T(1),
  });
  const s2 = setRow({
    id: 'y',
    sessionId: S.id,
    setNumber: 2,
    weightKg: 30,
    reps: 8,
    updatedAt: T(1),
  });
  const s1AsWarmup = { ...s1, isWarmup: true, updatedAt: T(30) };
  const s2AsS1 = { ...s2, setNumber: 1, updatedAt: T(30) };

  it('hernummering eerst, dan de opwarm-markering: geen fout, juist eindresultaat', async () => {
    await sync({ sessions: [S], sets: [s1, s2] });
    expect(await benchTargets()).toEqual([22.5, 30]); // 20×12 > 10 → +2,5

    // Tijdelijk claimen x (S1) en y (S1) hetzelfde slot: geen UNIQUE-fout.
    const r1 = await sync({ sets: [s2AsS1] });
    expect(r1.rejected).toEqual([]);
    expect(r1.results.sets?.applied).toEqual(['y']);
    expect(await benchTargets()).toEqual([30, null]); // nieuwste (y) wint het slot

    const r2 = await sync({ sets: [s1AsWarmup] });
    expect(r2.results.sets?.applied).toEqual(['x']);
    expect(await benchTargets()).toEqual([30, null]);
  });

  it('opwarm-markering eerst, dan de hernummering', async () => {
    await sync({ sessions: [S], sets: [s1, s2] });
    await sync({ sets: [s1AsWarmup] });
    await sync({ sets: [s2AsS1] });
    expect(await benchTargets()).toEqual([30, null]);
  });

  it('alles in één push, en daarna nog een oude retry', async () => {
    const r = await sync({ sessions: [S], sets: [s2AsS1, s1, s1AsWarmup, s2] });
    expect(r.rejected).toEqual([]);
    await sync({ sets: [s1, s2] }); // oude versies, bv. een vastgelopen wachtrij
    expect(await storedSet('x')).toMatchObject({ isWarmup: true, setNumber: 1 });
    expect(await storedSet('y')).toMatchObject({ isWarmup: false, setNumber: 1 });
    expect(await benchTargets()).toEqual([30, null]);
  });
});

describe('sync: validatie', () => {
  it('ongeldige rijen worden geweigerd, geldige rijen in dezelfde push wel overgenomen', async () => {
    const r = await sync({
      sessions: [S],
      sets: [
        setRow({ id: 'ok', sessionId: S.id }),
        setRow({ id: 'neg', sessionId: S.id, setNumber: 2, weightKg: -5 }),
        { id: 'kapot', sessionId: S.id },
        setRow({ id: 'tijd', sessionId: S.id, updatedAt: '2026-01-05 18:00' }),
      ],
    });
    expect(r.results.sets).toEqual({ applied: ['ok'], ignored: [] });
    expect(r.rejected.map((x) => [x.index, x.id, x.reason, x.issues[0]?.code])).toEqual([
      [1, 'neg', 'validation', 'weight_invalid'],
      [2, 'kapot', 'validation', 'invalid_shape'],
      [3, 'tijd', 'validation', 'invalid_shape'],
    ]);
  });

  it('een tombstone wordt wel op vorm, niet inhoudelijk gecontroleerd', async () => {
    // Bv. een set die met een oudere app-versie gelogd werd en nu verwijderd wordt.
    const r = await sync({
      sets: [
        setRow({ id: 'oud', sessionId: S.id, weightKg: -5, deletedAt: T(1), updatedAt: T(1) }),
      ],
    });
    expect(r.rejected).toEqual([]);
    expect(r.results.sets?.applied).toEqual(['oud']);
  });

  it('tijdstempels ver in de toekomst worden geweigerd', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const nearFuture = new Date(Date.now() + 60 * 1000).toISOString();
    const r = await sync({
      sessions: [S],
      sets: [
        setRow({ id: 'toekomst', sessionId: S.id, updatedAt: future }),
        setRow({ id: 'klok-iets-voor', sessionId: S.id, setNumber: 2, updatedAt: nearFuture }),
      ],
    });
    expect(r.rejected.map((x) => [x.id, x.reason, x.issues[0]?.code])).toEqual([
      ['toekomst', 'clock', 'timestamp_in_future'],
    ]);
    expect(r.results.sets?.applied).toEqual(['klok-iets-voor']);
  });

  it('een "clock"-rij wordt aanvaard zodra de client de tijd corrigeert', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const row = setRow({ id: 'klok', sessionId: S.id, updatedAt: future });
    const first = await sync({ sessions: [S], sets: [row] });
    expect(first.rejected.map((x) => x.reason)).toEqual(['clock']);
    expect(await storedSet('klok')).toBeUndefined(); // niets half opgeslagen

    const corrected = await sync({ sets: [{ ...row, updatedAt: new Date().toISOString() }] });
    expect(corrected.rejected).toEqual([]);
    expect(corrected.results.sets?.applied).toEqual(['klok']);
  });

  it('client-lus: clock-rij gecorrigeerd met serverTime en opnieuw gepusht, validation-rij in de foutenlijst', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const sent: OutboxEntry[] = [
      { entity: 'sessions', row: S },
      { entity: 'sets', row: setRow({ id: 'klok-lus', sessionId: S.id, updatedAt: future }) },
      {
        entity: 'sets',
        row: setRow({ id: 'fout-lus', sessionId: S.id, setNumber: 2, weightKg: -5 }),
      },
    ];
    const toChanges = (entries: readonly OutboxEntry[]) => {
      const out: Record<string, unknown[]> = {};
      for (const e of entries) (out[e.entity] ??= []).push(e.row);
      return out;
    };

    const first = await sync(toChanges(sent));
    expect(isCanonicalTimestamp(first.serverTime)).toBe(true);
    expect(Math.abs(Date.parse(first.serverTime) - Date.now())).toBeLessThan(60_000);

    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: first,
      localRows: [],
      clientNow: future,
    });
    expect(plan.failures.map((f) => f.entry.row.id)).toEqual(['fout-lus']);
    expect(plan.queue.map((e) => e.row.id)).toEqual(['klok-lus']);

    const second = await sync(toChanges(plan.queue));
    expect(second.rejected).toEqual([]);
    expect(await storedSet('klok-lus')).toBeDefined();
    expect(await storedSet('fout-lus')).toBeUndefined();
  });

  it('toestel loopt 1 uur voor: na de eerste sync worden nieuwe writes niet meer geweigerd', async () => {
    const localNow = () => Date.now() + 60 * 60 * 1000; // klok van het toestel
    let offset = 0; // nog nooit gesynct

    const before = await sync({
      sets: [
        setRow({ id: 'voor-sync', sessionId: S.id, updatedAt: syncedNow(localNow(), offset) }),
      ],
    });
    expect(before.rejected.map((x) => x.reason)).toEqual(['clock']);

    offset = planAfterSync({
      queue: [],
      sent: [],
      outcome: before,
      localRows: [],
      clientNow: new Date(localNow()).toISOString(),
    }).clockOffsetMs;
    expect(Math.round(offset / 60_000)).toBe(-60);

    const after = await sync({
      sessions: [S],
      sets: [setRow({ id: 'na-sync', sessionId: S.id, updatedAt: syncedNow(localNow(), offset) })],
    });
    expect(after.rejected).toEqual([]);
    expect(await storedSet('na-sync')).toBeDefined();
  });

  it('een ongeldige rij met een foute klok krijgt reden "validation" (hersyncen helpt niet)', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const r = await sync({
      sets: [setRow({ id: 'beide', sessionId: S.id, weightKg: -5, updatedAt: future })],
    });
    expect(r.rejected.map((x) => [x.id, x.reason])).toEqual([['beide', 'validation']]);
  });

  it('een oefening met ongeldige range wordt geweigerd', async () => {
    const r = await sync({
      exercises: [
        {
          id: 'eigen',
          name: 'Eigen oefening',
          incrementKg: 2,
          setCount: 2,
          defaultRange: { min: 10, max: 6 },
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
    expect(r.rejected[0]).toMatchObject({ id: 'eigen', reason: 'validation' });
    expect(r.rejected[0]?.issues[0]?.code).toBe('range_inverted');
  });

  it.each([
    ['geen JSON', 'nonsens'],
    ['onbekende entiteit', JSON.stringify({ since: 0, changes: { workouts: [] } })],
    ['negatieve cursor', JSON.stringify({ since: -1, changes: {} })],
    ['changes is een lijst', JSON.stringify({ since: 0, changes: [] })],
  ])('%s → 400', async (_name, body) => {
    const res = await call('/api/sync', { method: 'POST', body });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'bad_request' });
  });

  it('cursor groter dan de server kent (bv. na een restore) → volledige resync', async () => {
    const r = await sync({}, 999);
    expect(r.fullResync).toBe(true);
    expect(r.changes.exercises).toHaveLength(SEEDED_EXERCISES);
  });
});

describe('restore naar een oudere database', () => {
  const S2 = sessionRow('sessie-2', '2026-01-12T17:00:00.000Z');
  const bw = { id: 'bw-1', date: '2026-01-12', kg: 82.4, updatedAt: T(40), deletedAt: null };

  const TABLES = ['sync_state', 'exercises', 'sessions', 'sets', 'bodyweight'];
  type Snapshot = Record<string, Record<string, unknown>[]>;

  /** Momentopname van de ruwe tabellen, zoals een back-up. */
  async function takeSnapshot(): Promise<Snapshot> {
    const out: Snapshot = {};
    for (const t of TABLES) {
      out[t] = (await env.DB.prepare(`SELECT * FROM ${t}`).all<Record<string, unknown>>()).results;
    }
    return out;
  }

  /** Zet de database exact terug naar de momentopname. */
  async function restoreSnapshot(snapshot: Snapshot): Promise<void> {
    const statements = TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`));
    for (const t of TABLES) {
      for (const row of snapshot[t] ?? []) {
        const cols = Object.keys(row);
        statements.push(
          env.DB.prepare(
            `INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
          ).bind(...cols.map((c) => row[c])),
        );
      }
    }
    await env.DB.batch(statements);
  }

  /** Alles wat de server bewaart, zonder de seed, als vergelijkbare lijst. */
  async function serverState() {
    const { changes } = await sync({}, 0);
    const rows = [
      ...changes.sessions.map((r) => ['sessions', r] as const),
      ...changes.sets.map((r) => ['sets', r] as const),
      ...changes.bodyweight.map((r) => ['bodyweight', r] as const),
    ];
    return rows
      .map(([entity, r]) => `${entity}:${JSON.stringify(r, Object.keys(r).sort())}`)
      .sort();
  }

  it('client met nieuwere data: na fullResync + alles opnieuw pushen is de server weer volledig', async () => {
    // ── Vóór de back-up ──
    const a = setRow({ id: 'a', sessionId: S.id, weightKg: 30, reps: 8, updatedAt: T(1) });
    const b = setRow({
      id: 'b',
      sessionId: S.id,
      setNumber: 2,
      weightKg: 30,
      reps: 8,
      updatedAt: T(1),
    });
    const atBackup = await sync({ sessions: [S], sets: [a, b] });
    const backup = await takeSnapshot();

    // ── Ná de back-up: bewerking, delete, nieuwe sessie, nieuwe meting ──
    const aEdited = { ...a, reps: 11, updatedAt: T(20) };
    const bDeleted = { ...b, updatedAt: T(21), deletedAt: T(21) };
    const c = setRow({ id: 'c', sessionId: S2.id, weightKg: 32.5, reps: 7, updatedAt: T(41) });
    const latest = await sync({ sessions: [S2], sets: [aEdited, bDeleted, c], bodyweight: [bw] });

    // Dit is wat de client lokaal heeft (IndexedDB), en wat de server hoort te hebben.
    const clientRows = { sessions: [S, S2], sets: [aEdited, bDeleted, c], bodyweight: [bw] };
    const complete = await serverState();
    expect(await benchTargets()).toEqual([32.5, null]);

    // ── Restore: de server valt terug op de back-up ──
    await restoreSnapshot(backup);
    expect((await sync({}, 0)).cursor).toBe(atBackup.cursor);
    expect(await serverState()).not.toEqual(complete);
    expect(await benchTargets()).toEqual([30, 30]); // de oude toestand

    // ── De client synct met zijn (nu onbekende) cursor ──
    const r1 = await sync({}, latest.cursor);
    expect(r1.fullResync).toBe(true);

    // ── …en pusht daarop ALLES opnieuw ──
    const r2 = await sync(clientRows, 0);
    expect(r2.rejected).toEqual([]);
    expect(r2.fullResync).toBe(false);
    expect(r2.results.sets).toEqual({ applied: ['a', 'b', 'c'], ignored: [] });
    expect(r2.results.sessions).toEqual({ applied: [S2.id], ignored: [S.id] });
    expect(r2.results.bodyweight).toEqual({ applied: ['bw-1'], ignored: [] });

    expect(await serverState()).toEqual(complete);
    expect(await benchTargets()).toEqual([32.5, null]);

    // Nog eens alles pushen verandert niets meer.
    const r3 = await sync(clientRows, r2.cursor);
    expect(r3.results.sets).toEqual({ applied: [], ignored: ['a', 'b', 'c'] });
    expect(r3.fullResync).toBe(false);
  });

  it('data die alleen op de server stond (ander toestel) blijft behouden', async () => {
    // De herstelde server heeft een rij die deze client nooit zag: alles opnieuw pushen
    // mag die niet wissen of overschrijven.
    const other = setRow({ id: 'ander-toestel', sessionId: S.id, reps: 11, updatedAt: T(50) });
    await sync({ sessions: [S], sets: [other] });
    const stale = setRow({ id: 'ander-toestel', sessionId: S.id, reps: 6, updatedAt: T(2) });
    const r = await sync(
      { sets: [stale, setRow({ id: 'eigen', sessionId: S.id, setNumber: 2 })] },
      0,
    );
    expect(r.results.sets).toEqual({ applied: ['eigen'], ignored: ['ander-toestel'] });
    expect((await storedSet('ander-toestel'))?.reps).toBe(11);
  });
});

describe('seed', () => {
  it('alle seed-oefeningen hebben een vaste, letterlijk in de migratie opgenomen UUID', async () => {
    const seed = env.TEST_MIGRATIONS.find((m) => m.name.includes('seed_exercises'));
    const sql = (seed?.queries ?? []).join('\n');
    const UUID = /'([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})'/g;
    const literal = [...sql.matchAll(UUID)].map((m) => m[1]);

    const pulled = (await sync({}, 0)).changes.exercises.map((e) => e.id);
    expect(pulled).toHaveLength(SEEDED_EXERCISES);
    expect(new Set(literal).size).toBe(SEEDED_EXERCISES);
    expect([...pulled].sort()).toEqual([...literal].sort());
  });

  it('opnieuw seeden: geen duplicaten, eigen aanpassingen blijven, cursor gaat niet terug', async () => {
    const all = await sync({}, 0);
    const bench = all.changes.exercises.find((e) => e.id === BENCH);
    const edited = await sync({
      exercises: [{ ...bench, name: 'Bench (eigen naam)', updatedAt: T(1) }],
    });

    const seed = env.TEST_MIGRATIONS.find((m) => m.name.includes('seed_exercises'));
    for (let i = 0; i < 2; i++) {
      await env.DB.batch((seed?.queries ?? []).map((q) => env.DB.prepare(q)));
    }

    const after = await sync({}, 0);
    expect(after.changes.exercises).toHaveLength(SEEDED_EXERCISES);
    expect(new Set(after.changes.exercises.map((e) => e.id)).size).toBe(SEEDED_EXERCISES);
    expect(after.changes.exercises.find((e) => e.id === BENCH)?.name).toBe('Bench (eigen naam)');
    expect(after.cursor).toBe(edited.cursor);
  });

  it('een verwijderde seed-oefening komt niet terug bij opnieuw seeden', async () => {
    const all = await sync({}, 0);
    const bench = all.changes.exercises.find((e) => e.id === BENCH);
    await sync({ exercises: [{ ...bench, updatedAt: T(1), deletedAt: T(1) }] });
    const seed = env.TEST_MIGRATIONS.find((m) => m.name.includes('seed_exercises'));
    await env.DB.batch((seed?.queries ?? []).map((q) => env.DB.prepare(q)));
    const after = await sync({}, 0);
    expect(after.changes.exercises.find((e) => e.id === BENCH)?.deletedAt).toBe(T(1));
  });
});
