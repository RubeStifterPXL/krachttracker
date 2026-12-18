import { parseRow, type BodyweightRow, type MeasurementRow, type PhaseRow } from '@fit/core';
import { describe, expect, it } from 'vitest';
import {
  knownSites,
  logMeasurement,
  logWeight,
  saveFormula,
  setPhase,
  tombstone,
} from '../src/body/body';

const NOW = '2026-12-18T08:00:00.000Z';
const TODAY = '2026-12-18';
let n = 0;
const newId = () => `id-${++n}`;
const ok = <T>(r: { ok: boolean; entries?: { row: unknown }[] }) => {
  if (!r.ok) throw new Error('verwacht ok');
  return r.entries?.[0]?.row as T;
};

describe('gewicht loggen', () => {
  it('komma of punt; geldige rij volgens /core', () => {
    const row = ok<BodyweightRow>(
      logWeight({ rows: [], date: TODAY, kg: '81,4', today: TODAY, now: NOW, newId }),
    );
    expect(row).toMatchObject({ date: TODAY, kg: 81.4, deletedAt: null });
    expect(parseRow('bodyweight', row).ok).toBe(true);
    expect(
      ok<BodyweightRow>(
        logWeight({ rows: [], date: TODAY, kg: '81.4', today: TODAY, now: NOW, newId }),
      ).kg,
    ).toBe(81.4);
  });

  it('opnieuw invullen op dezelfde dag vervangt (zelfde id), een verwijderde telt niet', () => {
    const first = ok<BodyweightRow>(
      logWeight({ rows: [], date: TODAY, kg: '81', today: TODAY, now: NOW, newId }),
    );
    const again = ok<BodyweightRow>(
      logWeight({ rows: [first], date: TODAY, kg: '80,8', today: TODAY, now: NOW, newId }),
    );
    expect(again.id).toBe(first.id);
    const gone = { ...first, deletedAt: NOW };
    expect(
      ok<BodyweightRow>(
        logWeight({ rows: [gone], date: TODAY, kg: '80', today: TODAY, now: NOW, newId }),
      ).id,
    ).not.toBe(first.id);
  });

  it('weigert onzin: leeg, tekst, buiten 20–400, toekomst, ongeldige datum', () => {
    for (const kg of ['', 'abc', '5', '1.234,5', '999']) {
      expect(logWeight({ rows: [], date: TODAY, kg, today: TODAY, now: NOW, newId }).ok, kg).toBe(
        false,
      );
    }
    expect(
      logWeight({ rows: [], date: '2026-12-19', kg: '80', today: TODAY, now: NOW, newId }).ok,
    ).toBe(false);
    expect(
      logWeight({ rows: [], date: '18-12-2026', kg: '80', today: TODAY, now: NOW, newId }).ok,
    ).toBe(false);
  });
});

describe('fases', () => {
  it('bulk/cut met optioneel doelgewicht; zelfde startdatum = aanpassen', () => {
    const cut = ok<PhaseRow>(
      setPhase({
        phases: [],
        type: 'cut',
        startDate: '2026-11-01',
        targetKg: '78,5',
        today: TODAY,
        now: NOW,
        newId,
      }),
    );
    expect(cut).toMatchObject({ type: 'cut', targetKg: 78.5 });
    expect(parseRow('phases', cut).ok).toBe(true);
    const changed = ok<PhaseRow>(
      setPhase({
        phases: [cut],
        type: 'bulk',
        startDate: '2026-11-01',
        targetKg: '',
        today: TODAY,
        now: NOW,
        newId,
      }),
    );
    expect(changed).toMatchObject({ id: cut.id, type: 'bulk', targetKg: null });
  });

  it('ongeldig doelgewicht of datum → melding', () => {
    expect(
      setPhase({
        phases: [],
        type: 'cut',
        startDate: '2026-11-01',
        targetKg: 'veel',
        today: TODAY,
        now: NOW,
        newId,
      }).ok,
    ).toBe(false);
    expect(
      setPhase({
        phases: [],
        type: 'cut',
        startDate: 'gisteren',
        targetKg: '',
        today: TODAY,
        now: NOW,
        newId,
      }).ok,
    ).toBe(false);
  });
});

describe('omtrekmetingen', () => {
  it('plek genormaliseerd; zelfde dag + plek = vervangen; andere plek = nieuwe rij', () => {
    const a = ok<MeasurementRow>(
      logMeasurement({
        rows: [],
        date: TODAY,
        site: ' Taille ',
        cm: '84,5',
        today: TODAY,
        now: NOW,
        newId,
      }),
    );
    expect(a).toMatchObject({ site: 'taille', cm: 84.5 });
    expect(parseRow('measurements', a).ok).toBe(true);
    expect(
      ok<MeasurementRow>(
        logMeasurement({
          rows: [a],
          date: TODAY,
          site: 'taille',
          cm: '84',
          today: TODAY,
          now: NOW,
          newId,
        }),
      ).id,
    ).toBe(a.id);
    expect(
      ok<MeasurementRow>(
        logMeasurement({
          rows: [a],
          date: TODAY,
          site: 'borst',
          cm: '104',
          today: TODAY,
          now: NOW,
          newId,
        }),
      ).id,
    ).not.toBe(a.id);
  });

  it('eigen plekken komen bij de lijst; lege plek of onzin-cm → melding', () => {
    const own = { id: 'x', date: TODAY, site: 'nek', cm: 39, updatedAt: NOW, deletedAt: null };
    expect(knownSites([own])).toContain('nek');
    expect(
      logMeasurement({ rows: [], date: TODAY, site: ' ', cm: '80', today: TODAY, now: NOW, newId })
        .ok,
    ).toBe(false);
    expect(
      logMeasurement({
        rows: [],
        date: TODAY,
        site: 'taille',
        cm: '0',
        today: TODAY,
        now: NOW,
        newId,
      }).ok,
    ).toBe(false);
  });
});

describe('formules (batchcalculator)', () => {
  const ingredients = [
    { name: 'citrulline malaat', grams: '10' },
    { name: 'beta-alanine', grams: '3,2' },
    { name: '', grams: '' }, // lege regel wordt genegeerd
  ];

  it('opslaan met komma-decimalen; geldige rij volgens /core', () => {
    const r = saveFormula({
      formulas: [],
      id: null,
      name: 'Pre-workout',
      ingredients,
      now: NOW,
      newId,
    });
    const row = ok<{ ingredients: unknown }>(r);
    expect(row.ingredients).toEqual([
      { name: 'citrulline malaat', gramsPerServing: 10 },
      { name: 'beta-alanine', gramsPerServing: 3.2 },
    ]);
    expect(parseRow('formulas', row).ok).toBe(true);
  });

  it('dubbele naam, geen ingrediënten of half ingevuld → melding', () => {
    const existing = {
      id: 'f',
      name: 'Pre-workout',
      ingredients: [{ name: 'a', gramsPerServing: 1 }],
      updatedAt: NOW,
      deletedAt: null,
    };
    expect(
      saveFormula({
        formulas: [existing],
        id: null,
        name: 'pre-workout',
        ingredients,
        now: NOW,
        newId,
      }).ok,
    ).toBe(false);
    expect(
      saveFormula({
        formulas: [existing],
        id: 'f',
        name: 'Pre-workout',
        ingredients,
        now: NOW,
        newId,
      }).ok,
    ).toBe(true);
    expect(
      saveFormula({ formulas: [], id: null, name: 'X', ingredients: [], now: NOW, newId }).ok,
    ).toBe(false);
    expect(
      saveFormula({
        formulas: [],
        id: null,
        name: 'X',
        ingredients: [{ name: 'a', grams: '' }],
        now: NOW,
        newId,
      }).ok,
    ).toBe(false);
  });
});

it('verwijderen = tombstone met dezelfde id', () => {
  const row = {
    id: 'x',
    date: TODAY,
    kg: 80,
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
  };
  expect(tombstone('bodyweight', row, NOW)).toEqual({
    entity: 'bodyweight',
    row: { ...row, updatedAt: NOW, deletedAt: NOW },
  });
});
