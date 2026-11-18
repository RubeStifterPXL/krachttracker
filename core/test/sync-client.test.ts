import { describe, expect, it } from 'vitest';
import {
  isCanonicalTimestamp,
  planAfterSync,
  syncedNow,
  type OutboxEntry,
  type SyncOutcome,
} from '../src/index';

/**
 * Client-kant van de sync: wat er na een antwoord van /api/sync met de wachtrij gebeurt.
 * Regels (CLAUDE.md): "clock" → tijd corrigeren en opnieuw sturen; "validation" → naar een
 * zichtbare foutenlijst, nooit stil weg; fullResync → ALLE lokale rijen opnieuw pushen.
 */
const T = (minute: number) => new Date(Date.UTC(2026, 0, 5, 18, minute)).toISOString();
const SERVER_NOW = T(0);
const FUTURE = T(90); // client-klok 1,5 uur voor

const entry = (id: string, updatedAt = T(-5), deletedAt: string | null = null): OutboxEntry => ({
  entity: 'bodyweight',
  row: { id, date: '2026-01-05', kg: 82, updatedAt, deletedAt },
});
const setEntry = (id: string, updatedAt = T(-5)): OutboxEntry => ({
  entity: 'sets',
  row: { id, updatedAt, deletedAt: null },
});

const ok = (over: Partial<SyncOutcome> = {}): SyncOutcome => ({
  fullResync: false,
  serverTime: SERVER_NOW,
  rejected: [],
  ...over,
});

const ids = (entries: readonly OutboxEntry[]) => entries.map((e) => `${e.entity}:${e.row.id}`);

describe('client-sync: wachtrij na een antwoord', () => {
  it('aanvaarde rijen verlaten de wachtrij; een rij die ondertussen opnieuw bewerkt werd blijft', () => {
    const sent = [entry('a'), entry('b')];
    const queue = [entry('a'), entry('b', T(-1)), entry('c')]; // b bewerkt tijdens het verzoek
    const plan = planAfterSync({
      queue,
      sent,
      outcome: ok(),
      localRows: [],
      clientNow: SERVER_NOW,
    });
    expect(ids(plan.queue)).toEqual(['bodyweight:b', 'bodyweight:c']);
    expect(plan.queue[0]?.row.updatedAt).toBe(T(-1));
    expect(plan.failures).toEqual([]);
  });

  it('"clock": de rij krijgt de servertijd en blijft in de wachtrij; geen fout', () => {
    const sent = [entry('a', FUTURE), entry('weg', FUTURE, FUTURE)];
    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: ok({
        rejected: [
          { entity: 'bodyweight', index: 0, id: 'a', reason: 'clock', issues: [] },
          { entity: 'bodyweight', index: 1, id: 'weg', reason: 'clock', issues: [] },
        ],
      }),
      localRows: [],
      clientNow: FUTURE,
    });
    expect(plan.failures).toEqual([]);
    expect(plan.queue.map((e) => [e.row.id, e.row.updatedAt, e.row.deletedAt])).toEqual([
      ['a', SERVER_NOW, null],
      ['weg', SERVER_NOW, SERVER_NOW], // ook een tombstone-tijd wordt gecorrigeerd
    ]);
    // De gecorrigeerde rij moet ook lokaal opgeslagen worden, anders loopt die achter.
    expect(ids(plan.corrected)).toEqual(['bodyweight:a', 'bodyweight:weg']);
    expect(plan.clockOffsetMs).toBe(-90 * 60 * 1000);
  });

  it('"clock": de rij krijgt haar echte tijd (updatedAt + offset), nooit later dan nodig', () => {
    // Klok loopt 90 min voor. Bewerkt om lokaal T(80) = echt T(-10); gesynct om lokaal T(90).
    const sent = [entry('vroeg', T(80)), entry('weg', T(85), T(85))];
    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: ok({
        rejected: [
          { entity: 'bodyweight', index: 0, id: 'vroeg', reason: 'clock', issues: [] },
          { entity: 'bodyweight', index: 1, id: 'weg', reason: 'clock', issues: [] },
        ],
      }),
      localRows: [],
      clientNow: FUTURE,
    });
    expect(plan.queue.map((e) => [e.row.id, e.row.updatedAt, e.row.deletedAt])).toEqual([
      ['vroeg', T(-10), null],
      ['weg', T(-5), T(-5)],
    ]);
  });

  it('"clock": nooit een tijd na serverTime, ook niet als de klok tussendoor verspringt', () => {
    // updatedAt ligt nog verder dan clientNow (klok sprong terug na de bewerking).
    const sent = [entry('sprong', T(120))];
    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: ok({
        rejected: [{ entity: 'bodyweight', index: 0, id: 'sprong', reason: 'clock', issues: [] }],
      }),
      localRows: [],
      clientNow: FUTURE,
    });
    expect(plan.queue[0]?.row.updatedAt).toBe(SERVER_NOW);
  });
});

describe('client-sync: klokverschil', () => {
  it('syncedNow past de offset toe en geeft een canonieke tijdstempel', () => {
    const local = Date.parse(T(60));
    expect(syncedNow(local, -60 * 60 * 1000)).toBe(T(0));
    expect(syncedNow(local, 0)).toBe(T(60));
    expect(isCanonicalTimestamp(syncedNow(local + 0.4, 0))).toBe(true);
  });

  it('"validation": de rij gaat naar de zichtbare foutenlijst, met de rij en de reden', () => {
    const sent = [entry('ok'), entry('fout')];
    const issues = [{ path: 'kg', code: 'weight_invalid', message: 'Gewicht ongeldig' }];
    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: ok({
        rejected: [{ entity: 'bodyweight', index: 1, id: 'fout', reason: 'validation', issues }],
      }),
      localRows: [],
      clientNow: SERVER_NOW,
    });
    expect(plan.queue).toEqual([]);
    expect(plan.failures).toEqual([{ entry: sent[1], issues }]);
  });

  it('"validation" zonder bruikbare id (kapotte vorm): toch teruggevonden via de index', () => {
    const sent = [setEntry('s1'), entry('x')];
    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: ok({
        rejected: [{ entity: 'bodyweight', index: 0, id: null, reason: 'validation', issues: [] }],
      }),
      localRows: [],
      clientNow: SERVER_NOW,
    });
    // index telt per entiteit: bodyweight[0] is 'x', niet het eerste item van de lijst.
    expect(plan.failures.map((f) => f.entry.row.id)).toEqual(['x']);
  });

  it('een geweigerde rij verdwijnt nooit: wachtrij + foutenlijst bevatten alles wat niet aanvaard is', () => {
    const sent = [entry('a'), entry('b'), entry('c')];
    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: ok({
        rejected: [
          { entity: 'bodyweight', index: 0, id: 'a', reason: 'clock', issues: [] },
          { entity: 'bodyweight', index: 2, id: 'c', reason: 'validation', issues: [] },
        ],
      }),
      localRows: [],
      clientNow: SERVER_NOW,
    });
    expect([
      ...ids(plan.queue),
      ...plan.failures.map((f) => `${f.entry.entity}:${f.entry.row.id}`),
    ]).toEqual(['bodyweight:a', 'bodyweight:c']);
  });

  it('een bestaande fout blijft staan tot de gebruiker ze zelf wegklikt', () => {
    const old = { entry: entry('oud'), issues: [] };
    const plan = planAfterSync({
      queue: [],
      sent: [],
      outcome: ok(),
      localRows: [],
      clientNow: SERVER_NOW,
      failures: [old],
    });
    expect(plan.failures).toEqual([old]);
  });

  it('fullResync: ALLE lokale rijen gaan opnieuw in de wachtrij, ook al gesyncte', () => {
    const local = [entry('al-gesynct'), setEntry('ook-gesynct'), entry('nieuw')];
    const sent = [entry('nieuw')];
    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: ok({ fullResync: true }),
      localRows: local,
      clientNow: SERVER_NOW,
    });
    expect(ids(plan.queue).sort()).toEqual(
      ['bodyweight:al-gesynct', 'bodyweight:nieuw', 'sets:ook-gesynct'].sort(),
    );
    expect(plan.fullResync).toBe(true);
  });

  it('fullResync: een validation-fout gaat niet opnieuw mee, een clock-rij wel gecorrigeerd', () => {
    const local = [entry('fout'), entry('klok', FUTURE), entry('gewoon')];
    const sent = [entry('fout'), entry('klok', FUTURE)];
    const plan = planAfterSync({
      queue: sent,
      sent,
      outcome: ok({
        fullResync: true,
        rejected: [
          { entity: 'bodyweight', index: 0, id: 'fout', reason: 'validation', issues: [] },
          { entity: 'bodyweight', index: 1, id: 'klok', reason: 'clock', issues: [] },
        ],
      }),
      localRows: local,
      clientNow: FUTURE,
    });
    expect(plan.failures.map((f) => f.entry.row.id)).toEqual(['fout']);
    expect(plan.queue.map((e) => [e.row.id, e.row.updatedAt])).toEqual([
      ['klok', SERVER_NOW],
      ['gewoon', T(-5)],
    ]);
  });
});
