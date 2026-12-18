import { nextTargets, type ExerciseRow, type LoggedSet, type TemplateDayRow } from '@fit/core';
import { describe, expect, it } from 'vitest';
import {
  buildExercise,
  deleteExercise,
  draftFrom,
  knownMuscles,
  rangeOf,
} from '../src/exercises/exercise-form';
import { deleteDay, moveDay, moveExercise, renameDay } from '../src/templates/editor';

const NOW = '2026-12-18T10:00:00.000Z';
const newId = () => 'nieuw-id';
const base = { ...draftFrom(null, 'Hip thrust (machine)'), primary: ['bilspieren'] };

const ok = (r: ReturnType<typeof buildExercise>) => {
  if (!r.ok) throw new Error(r.message);
  return r.row;
};

const logged = (
  exerciseId: string,
  setNumber: number,
  weightKg: number,
  reps: number,
  range: { min: number; max: number },
): LoggedSet => ({
  id: `${setNumber}`,
  sessionId: 's1',
  exerciseId,
  setNumber,
  isWarmup: false,
  weightKg,
  reps,
  rir: null,
  note: null,
  range,
  updatedAt: NOW,
  deletedAt: null,
  sessionStartedAt: '2026-12-10T17:00:00.000Z',
});

describe('oefening aanmaken en bewerken (4b)', () => {
  it('nieuwe eigen oefening: geldige rij met nieuw id', () => {
    const row = ok(buildExercise({ draft: base, existing: null, all: [], now: NOW, newId }));
    expect(row).toMatchObject({
      id: 'nieuw-id',
      name: 'Hip thrust (machine)',
      setCount: 2,
      sameRangeForAllSets: true,
      setRanges: {},
      startWeightKg: null,
    });
  });

  it('aparte range per set (S1 6–8, S2 8–12): S1 30×9 / S2 30×11 → doelen 32,5 / 30', () => {
    const draft = {
      ...base,
      sameRange: false,
      setRanges: { '1': { min: 6, max: 8 }, '2': { min: 8, max: 12 } },
    };
    const row = ok(buildExercise({ draft, existing: null, all: [], now: NOW, newId }));
    const history = [
      logged(row.id, 1, 30, 9, { min: 6, max: 8 }),
      logged(row.id, 2, 30, 11, { min: 8, max: 12 }),
    ];
    expect(nextTargets(row, history).map((t) => t.targetWeightKg)).toEqual([32.5, 30]);
  });

  it('toggle weer aan: eigen ranges weg; minder sets: ranges van verdwenen sets weg', () => {
    const perSet = {
      ...base,
      setCount: 3,
      sameRange: false,
      setRanges: { '1': { min: 6, max: 8 }, '3': { min: 12, max: 15 } },
    };
    const three = ok(buildExercise({ draft: perSet, existing: null, all: [], now: NOW, newId }));
    // Set 2 zonder eigen range krijgt de standaardrange expliciet mee.
    expect(three.setRanges).toEqual({
      '1': { min: 6, max: 8 },
      '2': { min: 6, max: 10 },
      '3': { min: 12, max: 15 },
    });
    const two = ok(
      buildExercise({
        draft: { ...perSet, setCount: 2 },
        existing: three,
        all: [three],
        now: NOW,
        newId,
      }),
    );
    expect(Object.keys(two.setRanges)).toEqual(['1', '2']);
    const same = ok(
      buildExercise({
        draft: { ...draftFrom(two), sameRange: true },
        existing: two,
        all: [two],
        now: NOW,
        newId,
      }),
    );
    expect(same.setRanges).toEqual({});
    expect(rangeOf(draftFrom(three), 2)).toEqual({ min: 6, max: 10 });
  });

  it('startgewicht met komma; secundair zonder dubbel met primair; bewerken houdt het id', () => {
    const row = ok(
      buildExercise({
        draft: { ...base, startWeight: '22,5', secondary: ['bilspieren', 'hamstrings'] },
        existing: null,
        all: [],
        now: NOW,
        newId,
      }),
    );
    expect(row.startWeightKg).toBe(22.5);
    expect(row.secondaryMuscles).toEqual(['hamstrings']);
    expect(draftFrom(row).startWeight).toBe('22,5');
    const edited = ok(
      buildExercise({
        draft: { ...draftFrom(row), name: 'Hip thrust (barbell)' },
        existing: row,
        all: [row],
        now: NOW,
        newId: () => 'ander',
      }),
    );
    expect(edited.id).toBe(row.id);
  });

  it('weigert: lege of dubbele naam, geen primaire spiergroep, onzin-startgewicht, omgekeerde range', () => {
    const other = ok(buildExercise({ draft: base, existing: null, all: [], now: NOW, newId }));
    const bad = [
      { ...base, name: '  ' },
      { ...base, name: 'hip THRUST (machine)' },
      { ...base, primary: [] },
      { ...base, startWeight: 'veel' },
      { ...base, defaultRange: { min: 10, max: 6 } },
      { ...base, setCount: 0 },
    ];
    for (const draft of bad) {
      expect(
        buildExercise({ draft, existing: null, all: [other], now: NOW, newId }).ok,
        JSON.stringify(draft),
      ).toBe(false);
    }
    // Zichzelf bewerken is geen dubbele naam.
    expect(buildExercise({ draft: base, existing: other, all: [other], now: NOW, newId }).ok).toBe(
      true,
    );
  });

  it('verwijderen: tombstone en van alle dagen gehaald; spiergroepen uit levende oefeningen', () => {
    const ex = ok(buildExercise({ draft: base, existing: null, all: [], now: NOW, newId }));
    const day = (id: string, ids: string[]): TemplateDayRow => ({
      id,
      templateId: 't',
      name: id,
      position: 0,
      exerciseIds: ids,
      updatedAt: NOW,
      deletedAt: null,
    });
    const entries = deleteExercise(
      ex,
      [day('a', [ex.id, 'x']), day('b', ['x'])],
      '2026-12-18T11:00:00.000Z',
    );
    expect(entries.map((e) => [e.entity, e.row.id])).toEqual([
      ['exercises', ex.id],
      ['templateDays', 'a'],
    ]);
    expect(entries[0]?.row.deletedAt).toBe('2026-12-18T11:00:00.000Z');
    expect((entries[1]?.row as TemplateDayRow).exerciseIds).toEqual(['x']);
    const gone: ExerciseRow = { ...ex, primaryMuscles: ['weg'], deletedAt: NOW };
    expect(knownMuscles([ex, gone])).toEqual(['bilspieren']);
  });
});

describe('sjabloondagen beheren (4b)', () => {
  const day = (
    id: string,
    position: number,
    extra: Partial<TemplateDayRow> = {},
  ): TemplateDayRow => ({
    id,
    templateId: 't',
    name: id,
    position,
    exerciseIds: ['e1', 'e2', 'e3'],
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    ...extra,
  });

  it('dag omhoog/omlaag: alleen gewijzigde posities, herstelt gaten; rand = niets', () => {
    const days = [day('a', 0), day('b', 1), day('c', 5), day('weg', 2, { deletedAt: NOW })];
    expect(moveDay(days, 'c', -1, NOW).map((d) => [d.id, d.position])).toEqual([
      ['c', 1],
      ['b', 2],
    ]);
    expect(moveDay(days, 'a', -1, NOW)).toEqual([]);
  });

  it('oefening omhoog/omlaag; hernoemen; verwijderen = tombstone', () => {
    expect(moveExercise(day('a', 0), 'e3', -1, NOW)?.exerciseIds).toEqual(['e1', 'e3', 'e2']);
    expect(moveExercise(day('a', 0), 'e1', -1, NOW)).toBeNull();
    const r = renameDay(day('a', 0), '  Push A ', NOW);
    expect(r.ok && r.row.name).toBe('Push A');
    expect(renameDay(day('a', 0), ' ', NOW).ok).toBe(false);
    expect(deleteDay(day('a', 0), NOW).deletedAt).toBe(NOW);
  });
});
