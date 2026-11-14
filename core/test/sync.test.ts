import { describe, expect, it } from 'vitest';
import {
  canonicalHistory,
  findSlotConflicts,
  incomingWins,
  isCanonicalTimestamp,
  movingAverage7,
  nextTargets,
  prsByReps,
  weeklyVolume,
  type LoggedSet,
  type MuscleMap,
} from '../src/index';
import { exercise, session, shuffled } from './helpers';

const T = (minute: number) => new Date(Date.UTC(2026, 0, 5, 18, minute)).toISOString();

function only<T>(items: T[]): T {
  const [first] = items;
  if (items.length !== 1 || first === undefined)
    throw new Error(`verwacht 1, kreeg ${items.length}`);
  return first;
}

/** Elke volgorde van een lijst (voor kleine lijsten). */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

describe('last-write-wins-regel (gedeeld met de server)', () => {
  const live = (updatedAt: string) => ({ updatedAt, deletedAt: null });
  const dead = (updatedAt: string) => ({ updatedAt, deletedAt: updatedAt });

  it('nieuwer wint, ouder nooit', () => {
    expect(incomingWins(live(T(2)), live(T(1)))).toBe(true);
    expect(incomingWins(live(T(1)), live(T(2)))).toBe(false);
  });

  it('een oudere write overschrijft nooit een nieuwere tombstone', () => {
    expect(incomingWins(live(T(1)), dead(T(2)))).toBe(false);
  });

  it('een nieuwere write mag een tombstone wel overschrijven (bewust herstellen)', () => {
    expect(incomingWins(live(T(3)), dead(T(2)))).toBe(true);
  });

  it('bij gelijke tijd wint een tombstone; een herhaalde write is een no-op', () => {
    expect(incomingWins(dead(T(1)), live(T(1)))).toBe(true);
    expect(incomingWins(live(T(1)), dead(T(1)))).toBe(false);
    expect(incomingWins(live(T(1)), live(T(1)))).toBe(false);
    expect(incomingWins(dead(T(1)), dead(T(1)))).toBe(false);
  });

  it('accepteert alleen canonieke tijdstempels', () => {
    expect(isCanonicalTimestamp('2026-11-14T12:00:00.000Z')).toBe(true);
    expect(isCanonicalTimestamp('2026-11-14T12:00:00Z')).toBe(false);
    expect(isCanonicalTimestamp('2026-11-14T13:00:00.000+01:00')).toBe(false);
    expect(isCanonicalTimestamp('2026-02-30T12:00:00.000Z')).toBe(false);
    expect(isCanonicalTimestamp('nonsens')).toBe(false);
  });
});

describe('tombstones in de canonieke historie', () => {
  const single = exercise({ setCount: 1 });
  const [original] = session(0, [[30, 8]]);
  if (!original) throw new Error('geen set');
  const v1: LoggedSet = { ...original, updatedAt: T(1) };
  const tombstone: LoggedSet = { ...v1, updatedAt: T(2), deletedAt: T(2) };

  it('verwijderde sets tellen niet voor progressie, PRs en volume', () => {
    const muscles: MuscleMap = { bench: { primaryMuscles: ['borst'], secondaryMuscles: [] } };
    const [big] = session(7, [[40, 11]]);
    if (!big) throw new Error('geen set');
    const deletedBig: LoggedSet = { ...big, deletedAt: big.updatedAt };

    expect(nextTargets(single, [v1, deletedBig]).map((t) => t.targetWeightKg)).toEqual([30]);
    expect(prsByReps('bench', [v1, deletedBig]).map((p) => p.weightKg)).toEqual([30]);
    expect(weeklyVolume([deletedBig], muscles, '2026-W03')).toEqual({});
  });

  it('delete + nieuwe set op hetzelfde slot: in élke sync-volgorde telt de nieuwe set', () => {
    // S1 30×8 gelogd, verwijderd, en opnieuw gelogd als 32×11 (nieuwe UUID, zelfde slot).
    const replacement: LoggedSet = {
      ...v1,
      id: 'nieuwe-uuid',
      weightKg: 32,
      reps: 11,
      updatedAt: T(3),
    };
    for (const order of permutations([v1, tombstone, replacement])) {
      const history = canonicalHistory(order);
      expect(history.map((s) => s.id)).toEqual(['nieuwe-uuid']);
      expect(nextTargets(single, order).map((t) => t.targetWeightKg)).toEqual([34]);
      expect(findSlotConflicts(order)).toEqual([]);
    }
  });

  it('ook als de nieuwe set een OUDERE updatedAt heeft dan de tombstone', () => {
    // Bv. de nieuwe set werd op de gsm gelogd, de oude op de laptop pas later verwijderd.
    const replacement: LoggedSet = { ...v1, id: 'nieuwe-uuid', reps: 11, updatedAt: T(1) };
    const lateTombstone: LoggedSet = { ...v1, updatedAt: T(5), deletedAt: T(5) };
    for (const order of permutations([v1, lateTombstone, replacement])) {
      expect(canonicalHistory(order).map((s) => s.id)).toEqual(['nieuwe-uuid']);
    }
  });

  it('een oude retry ná de delete brengt de set niet terug', () => {
    const synced = [v1, tombstone, v1, v1]; // v1 komt nog twee keer binnen (retry)
    expect(canonicalHistory(synced)).toEqual([]);
    expect(nextTargets(single, synced).map((t) => t.reason)).toEqual(['no-history']);
    for (let seed = 1; seed <= 10; seed++) {
      expect(canonicalHistory(shuffled(synced, seed))).toEqual([]);
    }
  });

  it('een bewerking ná de delete herstelt de set wel', () => {
    const restored: LoggedSet = { ...v1, reps: 9, updatedAt: T(3), deletedAt: null };
    for (const order of permutations([v1, tombstone, restored])) {
      expect(only(canonicalHistory(order)).reps).toBe(9);
    }
  });

  it('delete en edit met exact dezelfde tijd: de delete wint, in elke volgorde', () => {
    const edit: LoggedSet = { ...v1, reps: 12, updatedAt: T(2) };
    for (const order of permutations([v1, tombstone, edit])) {
      expect(canonicalHistory(order)).toEqual([]);
    }
  });
});

describe('werkset → opwarmset met hernummering', () => {
  const single = exercise({ setCount: 1 });
  // Oorspronkelijk gelogd: S1 20×12 (was eigenlijk opwarmen) en S2 30×8.
  const [s1, s2] = session(0, [
    [20, 12],
    [30, 8],
  ]);
  if (!s1 || !s2) throw new Error('geen sets');
  // Achteraf: S1 wordt W1, S2 wordt S1 (zelfde UUID's, nieuwe versie).
  const s1AsWarmup: LoggedSet = { ...s1, isWarmup: true, setNumber: 1, updatedAt: T(30) };
  const s2AsS1: LoggedSet = { ...s2, setNumber: 1, updatedAt: T(30) };

  it('elke sync-volgorde geeft hetzelfde, conflictvrije resultaat', () => {
    for (const order of permutations([s1, s2, s1AsWarmup, s2AsS1])) {
      const history = canonicalHistory(order);
      expect(history.map((s) => [s.id, s.isWarmup, s.setNumber])).toEqual([
        [s1.id, true, 1],
        [s2.id, false, 1],
      ]);
      expect(findSlotConflicts(order)).toEqual([]);
      // Progressie op basis van S1 = 30×8 (de opwarmset 20×12 telt niet).
      expect(nextTargets(single, order).map((t) => t.targetWeightKg)).toEqual([30]);
    }
  });

  it('half gesynct (alleen de hernummering van S2 aangekomen): nieuwste wint het slot', () => {
    // Tijdelijk claimen s1 (oud, S1) en s2AsS1 (nieuw, S1) hetzelfde slot.
    const partial = [s1, s2AsS1];
    expect(findSlotConflicts(partial)).toHaveLength(1);
    expect(canonicalHistory(partial).map((s) => s.id)).toEqual([s2.id]);
  });
});

describe('tombstones bij lichaamsgewicht', () => {
  it('verwijderde metingen tellen niet en verdringen geen nieuwere meting op dezelfde dag', () => {
    const points = movingAverage7([
      { date: '2026-03-01', kg: 80 },
      { date: '2026-03-02', kg: 99, updatedAt: T(5), deletedAt: T(5) },
      { date: '2026-03-02', kg: 81, updatedAt: T(1) },
      { date: '2026-03-03', kg: 70, deletedAt: T(1) },
    ]);
    expect(points.map((p) => [p.date, p.kg])).toEqual([
      ['2026-03-01', 80],
      ['2026-03-02', 81],
    ]);
  });
});
