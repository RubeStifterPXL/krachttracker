import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  listFailures,
  mergePulled,
  openLocalDb,
  readOutbox,
  writeRows,
  getMeta,
} from '../src/data/store';
import { nextRetryDelayMs, nowIso, syncOnce } from '../src/data/sync';

/**
 * Sync-motor (fase 4a, stap 2): outbox pushen + pull in één /api/sync, het antwoord via
 * planAfterSync verwerken (clock-correctie, foutenlijst, fullResync) en de pull met
 * last-write-wins samenvoegen. De "server" hier speelt de antwoorden van /api/sync na.
 */
let n = 0;
const fresh = () => openLocalDb(`kt-sync-${++n}-${Date.now()}`);
const SERVER_NOW = '2026-11-19T09:00:00.000Z';
const T = (m: number) => new Date(Date.parse(SERVER_NOW) + m * 60_000).toISOString();
const bw = (id: string, updatedAt: string, kg = 82) => ({
  id,
  date: '2026-11-19',
  kg,
  updatedAt,
  deletedAt: null,
});
const emptyChanges = {
  exercises: [],
  templates: [],
  templateDays: [],
  sessions: [],
  sets: [],
  bodyweight: [],
  phases: [],
  measurements: [],
  formulas: [],
};

type Body = { since: number; changes: Record<string, { id: string }[]> };
/** Nagebootste /api/sync: bewaart wat er gepusht werd en geeft een vast antwoord terug. */
function server(answer: (body: Body) => Record<string, unknown>, onRequest?: () => Promise<void>) {
  const requests: Body[] = [];
  const fetchFn = async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Body;
    requests.push(body);
    await onRequest?.();
    return Response.json({
      cursor: 5,
      fullResync: false,
      serverTime: SERVER_NOW,
      results: {},
      rejected: [],
      changes: emptyChanges,
      ...answer(body),
    });
  };
  return { requests, fetch: fetchFn as typeof fetch };
}
const nowMs = () => Date.parse(SERVER_NOW);

describe('syncOnce', () => {
  it('pusht de outbox, neemt de pull over en bewaart de cursor; outbox is daarna leeg', async () => {
    const db = await fresh();
    await writeRows(db, [{ entity: 'bodyweight', row: bw('a', T(-1)) }]);
    const s = server(() => ({
      changes: { ...emptyChanges, bodyweight: [bw('van-server', T(-2), 70)] },
    }));
    const r = await syncOnce({ db, fetch: s.fetch, nowMs });
    expect(r).toMatchObject({ ok: true, pushed: 1 });
    expect(s.requests[0]).toMatchObject({ since: 0, changes: { bodyweight: [{ id: 'a' }] } });
    expect(await readOutbox(db)).toEqual([]);
    expect((await db.table('bodyweight').get('van-server'))?.kg).toBe(70);
    expect((await getMeta(db)).cursor).toBe(5);
  });

  it('"clock": rij blijft in de outbox met gecorrigeerde tijd, ook lokaal; klokverschil bewaard', async () => {
    const db = await fresh();
    const clientNow = () => Date.parse(T(60)); // toestel loopt 1 uur voor
    await writeRows(db, [{ entity: 'bodyweight', row: bw('klok', T(59)) }]);
    const s = server(() => ({
      rejected: [{ entity: 'bodyweight', index: 0, id: 'klok', reason: 'clock', issues: [] }],
    }));
    const r = await syncOnce({ db, fetch: s.fetch, nowMs: clientNow });
    expect(r).toMatchObject({ ok: true, needsMore: true });
    const [queued] = await readOutbox(db);
    expect(queued?.row.updatedAt).toBe(T(-1));
    expect((await db.table('bodyweight').get('klok'))?.updatedAt).toBe(T(-1));
    expect((await getMeta(db)).clockOffsetMs).toBe(-60 * 60_000);
    expect(await nowIso(db, clientNow())).toBe(SERVER_NOW);
  });

  it('"validation": naar de zichtbare foutenlijst, uit de outbox, lokale rij blijft', async () => {
    const db = await fresh();
    await writeRows(db, [{ entity: 'bodyweight', row: bw('fout', T(-1), -5) }]);
    const issues = [{ path: 'kg', code: 'weight_invalid', message: 'Gewicht ongeldig' }];
    const s = server(() => ({
      rejected: [{ entity: 'bodyweight', index: 0, id: 'fout', reason: 'validation', issues }],
    }));
    await syncOnce({ db, fetch: s.fetch, nowMs });
    expect(await readOutbox(db)).toEqual([]);
    expect((await listFailures(db)).map((f) => f.entry.row.id)).toEqual(['fout']);
    expect(await db.table('bodyweight').get('fout')).toBeTruthy();
  });

  it('fullResync: alle lokale rijen gaan opnieuw in de outbox en er volgt meteen een nieuwe ronde', async () => {
    const db = await fresh();
    await mergePulled(db, { bodyweight: [bw('al-gesynct', T(-10))] });
    await writeRows(db, [{ entity: 'bodyweight', row: bw('nieuw', T(-1)) }]);
    const s = server(() => ({ fullResync: true, cursor: 2 }));
    const r = await syncOnce({ db, fetch: s.fetch, nowMs });
    expect(r).toMatchObject({ ok: true, fullResync: true, needsMore: true });
    expect((await readOutbox(db)).map((e) => e.row.id).sort()).toEqual(['al-gesynct', 'nieuw']);
    expect((await getMeta(db)).cursor).toBe(2);
  });

  it('een bewerking tijdens het verzoek gaat niet verloren', async () => {
    const db = await fresh();
    await writeRows(db, [{ entity: 'bodyweight', row: bw('a', T(-2)) }]);
    const s = server(
      () => ({}),
      () => writeRows(db, [{ entity: 'bodyweight', row: bw('tussendoor', T(-1)) }]),
    );
    await syncOnce({ db, fetch: s.fetch, nowMs });
    expect((await readOutbox(db)).map((e) => e.row.id)).toEqual(['tussendoor']);
  });

  it('geen verbinding: outbox, foutenlijst en cursor blijven onaangeroerd', async () => {
    const db = await fresh();
    await writeRows(db, [{ entity: 'bodyweight', row: bw('a', T(-1)) }]);
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await syncOnce({ db, fetch: offline, nowMs })).toEqual({ ok: false, reason: 'offline' });
    expect(await readOutbox(db)).toHaveLength(1);
    expect((await getMeta(db)).cursor).toBe(0);
  });

  it('niet ingelogd (401) of serverfout: niets aangeraakt, reden teruggegeven', async () => {
    const db = await fresh();
    await writeRows(db, [{ entity: 'bodyweight', row: bw('a', T(-1)) }]);
    for (const [status, reason] of [
      [401, 'unauthorized'],
      [500, 'server'],
    ] as const) {
      const f = (async () => new Response('{}', { status })) as typeof fetch;
      expect(await syncOnce({ db, fetch: f, nowMs })).toEqual({ ok: false, reason, status });
      expect(await readOutbox(db)).toHaveLength(1);
    }
  });

  it('een lege outbox doet toch een pull (nieuwe data van andere toestellen)', async () => {
    const db = await fresh();
    const s = server(() => ({
      changes: { ...emptyChanges, bodyweight: [bw('ander-toestel', T(-1))] },
    }));
    expect(await syncOnce({ db, fetch: s.fetch, nowMs })).toMatchObject({ ok: true, pushed: 0 });
    expect(await db.table('bodyweight').get('ander-toestel')).toBeTruthy();
  });
});

describe('retry met backoff', () => {
  it('5 s, 10 s, 20 s, … tot maximaal 5 minuten', () => {
    expect([0, 1, 2, 3].map(nextRetryDelayMs)).toEqual([5_000, 10_000, 20_000, 40_000]);
    expect(nextRetryDelayMs(10)).toBe(300_000);
  });
});
