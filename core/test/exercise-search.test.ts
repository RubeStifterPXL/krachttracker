import { describe, expect, it } from 'vitest';
import { aliasesFor, findExercise, normalizeSearch, searchExercises } from '../src/index';

/** Een paar seed-oefeningen met hun vaste UUID's (zie worker/migrations/0002). */
const ex = (id: string, name: string, primary: string[], secondary: string[] = []) => ({
  id,
  name,
  primaryMuscles: primary,
  secondaryMuscles: secondary,
});
const BENCH = ex(
  'c3cc5582-d983-4756-989d-6be611f6088b',
  'Bankdrukken (stang)',
  ['borst'],
  ['triceps'],
);
const INCLINE = ex('a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb', 'Schuin bankdrukken (dumbbells)', [
  'borst',
]);
const DB_BENCH = ex('d5ea7e59-597d-4d18-a110-2e2e81862dd4', 'Bankdrukken (dumbbells)', ['borst']);
const RDL = ex(
  '6ddbe903-a436-4472-ae4d-ec5b108c6fd8',
  'Roemeense deadlift',
  ['hamstrings'],
  ['bilspieren'],
);
const DEADLIFT = ex('c45d771e-0a93-4b47-a87f-e0448b54ed2a', 'Deadlift', [
  'bilspieren',
  'hamstrings',
]);
const PULLUP = ex('eac9230d-909b-44e4-ad1f-2b202c300553', 'Optrekken', ['rug'], ['biceps']);
const CALF = ex('76496299-8c26-4392-987d-ca7f6eda59de', 'Kuitheffen', ['kuiten']);
const CUSTOM = ex('eigen-1', 'Pec deck (machine)', ['borst']);
const ALL = [BENCH, INCLINE, DB_BENCH, RDL, DEADLIFT, PULLUP, CALF, CUSTOM];

const ids = (list: readonly { id: string }[]) => list.map((e) => e.id);

describe('normalizeSearch', () => {
  it('hoofdletters, accenten, haakjes, streepjes en dubbele spaties maken niet uit', () => {
    expect(normalizeSearch('  Bench-Press ')).toBe('bench press');
    expect(normalizeSearch('Bankdrukken (Stang)')).toBe('bankdrukken stang');
    expect(normalizeSearch('Rôemeense   DEADLIFT')).toBe('roemeense deadlift');
  });
});

describe('findExercise: één oefening, kandidaten of niets', () => {
  it.each(['bench', 'Bench Press', 'BENCH PRESS', 'barbell bench press', 'bankdrukken stang'])(
    '"%s" → Bankdrukken (stang)',
    (q) => {
      const r = findExercise(ALL, q);
      expect(r.kind).toBe('one');
      expect(r.kind === 'one' && r.exercise.id).toBe(BENCH.id);
    },
  );

  it('id werkt ook', () => {
    const r = findExercise(ALL, BENCH.id);
    expect(r.kind === 'one' && r.exercise.id).toBe(BENCH.id);
  });

  it('"Bankdrukken" (deelstring) → meerdere kandidaten, geen fout', () => {
    const r = findExercise(ALL, 'Bankdrukken');
    expect(r.kind).toBe('many');
    expect(r.kind === 'many' && ids(r.candidates).sort()).toEqual(
      [BENCH.id, DB_BENCH.id, INCLINE.id].sort(),
    );
  });

  it('exacte naam wint van een deelstring: "Deadlift" is niet ook de Roemeense', () => {
    const r = findExercise(ALL, 'deadlift');
    expect(r.kind === 'one' && r.exercise.id).toBe(DEADLIFT.id);
  });

  it.each([
    ['RDL', RDL.id],
    ['romanian deadlift', RDL.id],
    ['pull-up', PULLUP.id],
    ['pullups', PULLUP.id],
    ['calf raise', CALF.id],
    ['incline dumbbell press', INCLINE.id],
    ['dumbbell bench press', DB_BENCH.id],
  ])('Engelse alias "%s"', (q, id) => {
    const r = findExercise(ALL, q);
    expect(r.kind === 'one' && r.exercise.id, q).toBe(id);
  });

  it('eigen oefeningen (zonder aliassen) vindbaar op deelstring', () => {
    const r = findExercise(ALL, 'pec deck');
    expect(r.kind === 'one' && r.exercise.id).toBe(CUSTOM.id);
  });

  it('niets gevonden → none', () => {
    expect(findExercise(ALL, 'zumba').kind).toBe('none');
    expect(findExercise(ALL, '   ').kind).toBe('none');
  });

  it('aliassen hangen aan de vaste seed-UUID: een hernoemde oefening blijft vindbaar', () => {
    const renamed = [{ ...BENCH, name: 'Mijn bank' }, INCLINE];
    const r = findExercise(renamed, 'bench press');
    expect(r.kind === 'one' && r.exercise.id).toBe(BENCH.id);
    expect(aliasesFor(BENCH.id)).toContain('bench press');
    expect(aliasesFor('eigen-1')).toEqual([]);
  });
});

describe('searchExercises (list_exercises)', () => {
  it('zonder filter: alles, alfabetisch', () => {
    expect(searchExercises(ALL, {}).map((e) => e.name)).toEqual(
      [...ALL].map((e) => e.name).sort((a, b) => a.localeCompare(b, 'nl')),
    );
  });

  it('filter op spiergroep (primair of secundair, hoofdletterongevoelig)', () => {
    expect(ids(searchExercises(ALL, { muscle: 'Borst' })).sort()).toEqual(
      [BENCH.id, INCLINE.id, DB_BENCH.id, CUSTOM.id].sort(),
    );
    expect(ids(searchExercises(ALL, { muscle: 'triceps' }))).toEqual([BENCH.id]);
  });

  it('zoekterm op naam of alias (deelstring)', () => {
    expect(ids(searchExercises(ALL, { query: 'bench' })).sort()).toEqual(
      [BENCH.id, INCLINE.id, DB_BENCH.id].sort(),
    );
    expect(ids(searchExercises(ALL, { query: 'deadlift' })).sort()).toEqual(
      [DEADLIFT.id, RDL.id].sort(),
    );
  });

  it('zoekterm en spiergroep samen', () => {
    expect(ids(searchExercises(ALL, { query: 'deadlift', muscle: 'hamstrings' })).sort()).toEqual(
      [DEADLIFT.id, RDL.id].sort(),
    );
    expect(ids(searchExercises(ALL, { query: 'deadlift', muscle: 'kuiten' }))).toEqual([]);
  });
});
