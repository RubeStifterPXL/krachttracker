import { describe, expect, it } from 'vitest';
import {
  addDays,
  movingAverage7,
  phaseProgress,
  phaseZones,
  type Phase,
  type WeightEntry,
} from '../src/index';
import { shuffled } from './helpers';

/** Dagelijkse metingen vanaf `start`: kg(i) voor dag i. */
function daily(start: string, count: number, kg: (i: number) => number): WeightEntry[] {
  return Array.from({ length: count }, (_, i) => ({ date: addDays(start, i), kg: kg(i) }));
}

describe('7-daags voortschrijdend gemiddelde', () => {
  it('middelt de dag zelf en de 6 dagen ervoor', () => {
    const points = movingAverage7(daily('2026-03-01', 8, (i) => 80 + i)); // 80 … 87
    expect(points.map((p) => p.avg7)).toEqual([80, 80.5, 81, 81.5, 82, 82.5, 83, 84]);
    expect(points[6]).toEqual({ date: '2026-03-07', kg: 86, avg7: 83, samples: 7 });
    expect(points[7]?.samples).toBe(7); // 1 maart valt eruit
  });

  it('ontbrekende dagen tellen niet mee; het venster is 7 kalenderdagen', () => {
    const points = movingAverage7([
      { date: '2026-03-01', kg: 80 },
      { date: '2026-03-07', kg: 82 }, // venster 1–7 maart: 80 en 82
      { date: '2026-03-08', kg: 87 }, // venster 2–8 maart: 82 en 87
      { date: '2026-03-20', kg: 90 }, // alleen zichzelf
    ]);
    expect(points.map((p) => [p.avg7, p.samples])).toEqual([
      [80, 1],
      [81, 2],
      [84.5, 2],
      [90, 1],
    ]);
  });

  it('volgorde maakt niet uit; bij twee metingen op één dag wint de nieuwste', () => {
    const entries: WeightEntry[] = [
      ...daily('2026-03-01', 10, (i) => 80 + i * 0.3),
      { date: '2026-03-04', kg: 99, updatedAt: '2026-03-04T08:00:00.000Z' },
    ];
    const expected = movingAverage7(entries);
    expect(expected.find((p) => p.date === '2026-03-04')?.kg).toBe(99);
    expect(expected).toHaveLength(10);
    expect(movingAverage7(shuffled(entries, 11))).toEqual(expected);
  });

  it('geen metingen → leeg', () => {
    expect(movingAverage7([])).toEqual([]);
  });
});

describe('fases', () => {
  const phases: Phase[] = [
    { id: 'p2', type: 'bulk', startDate: '2026-03-02' },
    { id: 'p1', type: 'cut', startDate: '2026-01-05', targetKg: 85 },
    { id: 'p3', type: 'cut', startDate: '2026-09-01' }, // nog niet begonnen
  ];

  it('zones sluiten op elkaar aan; de laatste loopt tot vandaag', () => {
    expect(phaseZones(phases, '2026-03-20')).toEqual([
      {
        id: 'p1',
        type: 'cut',
        startDate: '2026-01-05',
        targetKg: 85,
        endDate: '2026-03-01',
        current: false,
      },
      { id: 'p2', type: 'bulk', startDate: '2026-03-02', endDate: '2026-03-20', current: true },
    ]);
  });

  it('gewichtsverandering per week sinds de start van de fase', () => {
    // Week vóór de cut stabiel op 90 kg; vanaf 5 jan elke dag 0,1 kg eraf, 36 metingen.
    const entries = [
      ...daily('2025-12-29', 7, () => 90),
      ...daily('2026-01-05', 36, (i) => 90 - 0.1 * i),
    ];
    const [cut] = phaseZones(phases, '2026-02-09');
    if (!cut) throw new Error('geen fase');

    expect(phaseProgress(cut, entries)).toEqual({
      phase: cut,
      startAvgKg: 90, // gemiddelde van 30 dec – 5 jan
      currentAvgKg: 86.8, // gemiddelde van 3–9 feb (dag 29–35)
      changeKg: -3.2,
      days: 35,
      kgPerWeek: -0.64,
      remainingKg: -1.8, // doel 85
      onTrack: true,
      weeksToTarget: 2.8,
    });
  });

  it('telt alleen metingen binnen de fase', () => {
    const entries = [
      ...daily('2026-01-05', 56, (i) => 90 - 0.1 * i), // cut t/m 1 maart
      ...daily('2026-03-02', 15, (i) => 84.5 + 0.05 * i), // bulk
    ];
    const [cut, bulk] = phaseZones(phases, '2026-03-16');
    if (!cut || !bulk) throw new Error('geen fases');

    expect(phaseProgress(cut, entries)?.days).toBe(55);
    const p = phaseProgress(bulk, entries);
    expect(p?.days).toBe(14);
    expect(p?.onTrack).toBe(true);
    expect(p?.kgPerWeek).toBeGreaterThan(0);
    expect(p?.remainingKg).toBeNull();
    expect(p?.weeksToTarget).toBeNull();
  });

  it('minder dan 7 dagen data → nog geen tempo', () => {
    const [cut] = phaseZones(phases, '2026-01-08');
    if (!cut) throw new Error('geen fase');
    const p = phaseProgress(
      cut,
      daily('2026-01-05', 4, (i) => 90 - 0.1 * i),
    );
    expect(p?.kgPerWeek).toBeNull();
    expect(p?.onTrack).toBeNull();
    expect(p?.weeksToTarget).toBeNull();
    expect(p?.days).toBe(3);
  });

  it('verkeerde richting → niet op schema, geen prognose', () => {
    const [cut] = phaseZones(phases, '2026-02-01');
    if (!cut) throw new Error('geen fase');
    const p = phaseProgress(
      cut,
      daily('2026-01-05', 28, (i) => 90 + 0.05 * i),
    );
    expect(p?.onTrack).toBe(false);
    expect(p?.weeksToTarget).toBeNull();
  });

  it('geen metingen in de fase → null', () => {
    const [cut] = phaseZones(phases, '2026-02-01');
    if (!cut) throw new Error('geen fase');
    expect(phaseProgress(cut, [{ date: '2025-11-01', kg: 90 }])).toBeNull();
  });
});
