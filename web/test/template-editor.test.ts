import { describe, expect, it } from 'vitest';
import type { ExerciseRow, TemplateDayRow, TemplateRow } from '@fit/core';
import {
  addExercise,
  createDay,
  daysUsing,
  removeExercise,
  setExerciseSets,
} from '../src/templates/editor';

/**
 * Minimale sjablooneditor (fase 4a): dag aanmaken met een naam, oefeningen toevoegen in
 * volgorde, per oefening sets + één rep-range (geldt in ALLE sjablonen). Geen herschikken,
 * geen range per set, geen startgewicht (dat is 4b).
 */
const NOW = '2026-11-19T10:00:00.000Z';
const ids = ['id-1', 'id-2', 'id-3'];
const newId = () => ids.shift() ?? 'id-x';

const bench: ExerciseRow = {
  id: 'bench',
  name: 'Bench press (barbell)',
  incrementKg: 2.5,
  setCount: 2,
  defaultRange: { min: 6, max: 10 },
  sameRangeForAllSets: true,
  setRanges: {},
  startWeightKg: null,
  primaryMuscles: ['borst'],
  secondaryMuscles: [],
  updatedAt: '2000-01-01T00:00:00.000Z',
  deletedAt: null,
};
const template: TemplateRow = { id: 't1', name: 'Mijn schema', updatedAt: NOW, deletedAt: null };
const day = (over: Partial<TemplateDayRow> = {}): TemplateDayRow => ({
  id: 'd1',
  templateId: 't1',
  name: 'Upper A',
  position: 0,
  exerciseIds: [],
  updatedAt: '2026-11-19T09:00:00.000Z',
  deletedAt: null,
  ...over,
});

describe('dag aanmaken', () => {
  it('eerste dag: maakt ook het schema "Mijn schema" aan', () => {
    const r = createDay({ templates: [], days: [], name: '  Upper A ', now: NOW, newId });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries.map((e) => e.entity)).toEqual(['templates', 'templateDays']);
    const [t, d] = r.entries;
    expect(t?.row).toMatchObject({ name: 'Mijn schema', updatedAt: NOW, deletedAt: null });
    expect(d?.row).toMatchObject({
      templateId: t?.row.id,
      name: 'Upper A',
      position: 0,
      exerciseIds: [],
    });
  });

  it('volgende dag: in het bestaande schema, achteraan', () => {
    const r = createDay({ templates: [template], days: [day()], name: 'Lower A', now: NOW, newId });
    expect(r.ok && r.entries.map((e) => [e.entity, e.row.position ?? null])).toEqual([
      ['templateDays', 1],
    ]);
  });

  it('lege naam wordt geweigerd', () => {
    const r = createDay({ templates: [template], days: [], name: '   ', now: NOW, newId });
    expect(r.ok).toBe(false);
  });
});

describe('oefening toevoegen', () => {
  it('achteraan in volgorde van toevoegen, met nieuwe updatedAt', () => {
    const d1 = addExercise(day({ exerciseIds: ['a'] }), 'bench', NOW);
    expect(d1).toMatchObject({ exerciseIds: ['a', 'bench'], updatedAt: NOW });
  });

  it('dezelfde oefening twee keer op een dag kan niet (max. 1x per sessie)', () => {
    expect(addExercise(day({ exerciseIds: ['bench'] }), 'bench', NOW)).toBeNull();
  });
});

describe('sets en rep-range (globaal per oefening)', () => {
  it('zet sets + één range voor alle sets, nieuwe updatedAt', () => {
    const r = setExerciseSets(bench, { setCount: 3, min: 8, max: 12 }, NOW);
    expect(r.ok && r.row).toMatchObject({
      setCount: 3,
      defaultRange: { min: 8, max: 12 },
      sameRangeForAllSets: true,
      setRanges: {},
      updatedAt: NOW,
    });
  });

  it.each([
    [{ setCount: 0, min: 6, max: 10 }],
    [{ setCount: 2, min: 10, max: 6 }],
    [{ setCount: 2, min: 0, max: 6 }],
  ])('ongeldige invoer %o wordt geweigerd', (input) => {
    expect(setExerciseSets(bench, input, NOW).ok).toBe(false);
  });

  it('daysUsing: in welke sjabloondagen staat de oefening (voor de waarschuwing)', () => {
    const days = [
      day({ id: 'd1', name: 'Upper A', exerciseIds: ['bench'] }),
      day({ id: 'd2', name: 'Upper B', exerciseIds: ['row', 'bench'] }),
      day({ id: 'd3', name: 'Lower A', exerciseIds: ['squat'] }),
      day({ id: 'd4', name: 'Oud', exerciseIds: ['bench'], deletedAt: NOW }),
    ];
    expect(daysUsing('bench', days).map((d) => d.name)).toEqual(['Upper A', 'Upper B']);
  });
});

describe('oefening verwijderen uit een dag', () => {
  it('haalt alleen die oefening weg, volgorde van de rest blijft, nieuwe updatedAt', () => {
    const d = removeExercise(day({ exerciseIds: ['a', 'bench', 'c'] }), 'bench', NOW);
    expect(d).toMatchObject({ exerciseIds: ['a', 'c'], updatedAt: NOW, deletedAt: null });
  });

  it('oefening staat niet op de dag → geen wijziging (null)', () => {
    expect(removeExercise(day({ exerciseIds: ['a'] }), 'bench', NOW)).toBeNull();
  });

  it('de oefening zelf blijft bestaan (alleen de dag verandert)', () => {
    const d = removeExercise(day({ exerciseIds: ['bench'] }), 'bench', NOW);
    expect(d?.exerciseIds).toEqual([]);
    expect(bench.deletedAt).toBeNull();
  });
});

describe('stapgrootte in de editor (geldt in alle sjablonen)', () => {
  it('stapgrootte wordt mee opgeslagen', () => {
    const r = setExerciseSets(bench, { setCount: 2, min: 6, max: 10, incrementKg: 1.25 }, NOW);
    expect(r.ok && r.row.incrementKg).toBe(1.25);
  });

  it('zonder stapgrootte blijft de bestaande', () => {
    const r = setExerciseSets(bench, { setCount: 2, min: 6, max: 10 }, NOW);
    expect(r.ok && r.row.incrementKg).toBe(2.5);
  });

  it.each([0, 1.255, -1])('ongeldige stap %s wordt geweigerd', (incrementKg) => {
    expect(setExerciseSets(bench, { setCount: 2, min: 6, max: 10, incrementKg }, NOW).ok).toBe(
      false,
    );
  });
});
