import { movingAverage7, phaseZones } from '@fit/core';
import { describe, expect, it } from 'vitest';
import { buildTimeChart, DEFAULT_BOX, nearestDate, niceDomain, shortDate } from '../src/body/chart';

const weights = Array.from({ length: 28 }, (_, i) => ({
  date: `2026-11-${String(i + 1).padStart(2, '0')}`,
  kg: 82 - i * 0.1,
}));

describe('gewichtsgrafiek (model)', () => {
  it('y-as met ronde ticks en lucht rond de data', () => {
    const d = niceDomain([79.3, 82]);
    expect(d.step).toBe(1);
    expect(d.min).toBeLessThanOrEqual(79.3);
    expect(d.max).toBeGreaterThanOrEqual(82);
    expect(niceDomain([80, 80]).max).toBeGreaterThan(80); // één waarde: geen deling door 0
  });

  it('punten en 7-daags gemiddelde binnen het venster; lijn = gemiddelde', () => {
    const avg = movingAverage7(weights);
    const m = buildTimeChart({
      points: weights.map((w) => ({ date: w.date, value: w.kg })),
      line: avg.map((p) => ({ date: p.date, value: p.avg7 })),
      from: '2026-11-15',
      to: '2026-11-28',
    });
    if (!m) throw new Error('geen model');
    expect(m.dots).toHaveLength(14);
    expect(m.line).toHaveLength(14);
    expect(m.linePath.startsWith('M')).toBe(true);
    // Eerste punt links in de plot, laatste rechts.
    expect(m.dots[0]?.x).toBeCloseTo(DEFAULT_BOX.left, 5);
    expect(m.dots.at(-1)?.x).toBeCloseTo(DEFAULT_BOX.width - DEFAULT_BOX.right, 5);
    // Lager gewicht = lager in de grafiek (grotere y).
    expect((m.dots.at(-1)?.y ?? 0) > (m.dots[0]?.y ?? 0)).toBe(true);
    expect(m.xTicks.map((t) => t.label)).toEqual(['15 nov', '19 nov', '24 nov', '28 nov']);
  });

  it('fase-zones: bijgesneden op het venster, met label (identiteit niet alleen via kleur)', () => {
    const zones = phaseZones(
      [
        { id: 'b', type: 'bulk', startDate: '2026-10-01', targetKg: null },
        { id: 'c', type: 'cut', startDate: '2026-11-20', targetKg: 78 },
      ],
      '2026-11-28',
    );
    const m = buildTimeChart({
      points: weights.map((w) => ({ date: w.date, value: w.kg })),
      zones,
      from: '2026-11-15',
      to: '2026-11-28',
    });
    if (!m) throw new Error('geen model');
    expect(m.zones.map((z) => [z.type, z.label])).toEqual([
      ['bulk', 'Bulk'],
      ['cut', 'Cut'],
    ]);
    const [bulk, cut] = m.zones;
    expect(bulk?.x).toBeCloseTo(DEFAULT_BOX.left, 5);
    // Bulk eindigt waar de cut begint (geen gat, geen overlap).
    expect((bulk?.x ?? 0) + (bulk?.width ?? 0)).toBeCloseTo(cut?.x ?? -1, 5);
    expect((cut?.x ?? 0) + (cut?.width ?? 0)).toBeLessThanOrEqual(
      DEFAULT_BOX.width - DEFAULT_BOX.right + 1e-9,
    );
  });

  it('geen data in het venster → geen grafiek; crosshair kiest de dichtste dag', () => {
    expect(buildTimeChart({ points: [], from: '2026-11-01', to: '2026-11-30' })).toBeNull();
    const m = buildTimeChart({
      points: weights.map((w) => ({ date: w.date, value: w.kg })),
      from: '2026-11-01',
      to: '2026-11-28',
    });
    if (!m) throw new Error('geen model');
    const target = m.dots.find((d) => d.date === '2026-11-10');
    expect(nearestDate(m, (target?.x ?? 0) + 1)).toBe('2026-11-10');
    expect(shortDate('2026-01-05')).toBe('5 jan');
  });
});
