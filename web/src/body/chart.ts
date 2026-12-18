import { addDays, diffDays, formatDecimal, type PhaseZone } from '@fit/core';

/**
 * Model van een tijdgrafiek (puur, testbaar): x = kalenderdagen, één y-as. Losse metingen
 * als punten, optioneel een lijn (7-daags gemiddelde) en gekleurde fase-zones op de
 * achtergrond. De React-component tekent alleen wat hier berekend wordt.
 */
export interface TimePoint {
  readonly date: string;
  readonly value: number;
}

export interface ChartBox {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export const DEFAULT_BOX: ChartBox = {
  width: 340,
  height: 200,
  left: 40,
  right: 10,
  top: 22,
  bottom: 24,
};

export interface ChartModel {
  readonly box: ChartBox;
  readonly from: string;
  readonly to: string;
  readonly yTicks: { value: number; y: number; label: string }[];
  readonly xTicks: { date: string; x: number; label: string }[];
  readonly dots: { date: string; value: number; x: number; y: number }[];
  readonly linePath: string;
  readonly line: { date: string; value: number; x: number; y: number }[];
  readonly zones: { type: 'bulk' | 'cut'; x: number; width: number; label: string }[];
}

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];

/** "Mooie" y-as: ~4 ticks op een rond getal, met wat lucht boven en onder de data. */
export function niceDomain(values: readonly number[]): { min: number; max: number; step: number } {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(hi - lo, 1);
  const step = STEPS.find((s) => span / s <= 5) ?? 100;
  const min = Math.floor((lo - span * 0.05) / step) * step;
  const max = Math.ceil((hi + span * 0.05) / step) * step;
  return { min: round(min), max: round(max === min ? min + step : max), step };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
export const shortDate = (date: string) =>
  `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''}`;

export function buildTimeChart(input: {
  points: readonly TimePoint[];
  line?: readonly TimePoint[];
  zones?: readonly PhaseZone[];
  from: string;
  to: string;
  box?: ChartBox;
}): ChartModel | null {
  const box = input.box ?? DEFAULT_BOX;
  const inRange = (p: TimePoint) => p.date >= input.from && p.date <= input.to;
  const points = input.points.filter(inRange);
  const line = (input.line ?? []).filter(inRange);
  if (points.length === 0 && line.length === 0) return null;

  const days = Math.max(diffDays(input.from, input.to), 1);
  const plotW = box.width - box.left - box.right;
  const plotH = box.height - box.top - box.bottom;
  const x = (date: string) => box.left + (diffDays(input.from, date) / days) * plotW;
  const { min, max, step } = niceDomain([...points, ...line].map((p) => p.value));
  const y = (v: number) => box.top + (1 - (v - min) / (max - min)) * plotH;

  const yTicks = [];
  for (let v = min; v <= max + 1e-9; v = round(v + step)) {
    yTicks.push({ value: v, y: y(v), label: formatDecimal(v, 1) });
  }

  const tickCount = 4;
  const xTicks = Array.from({ length: tickCount }, (_, i) => {
    const date = addDays(input.from, Math.round((days * i) / (tickCount - 1)));
    return { date, x: x(date), label: shortDate(date) };
  });

  const linePts = line.map((p) => ({ ...p, x: x(p.date), y: y(p.value) }));
  const linePath = linePts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join('');

  const zones = (input.zones ?? [])
    .filter((z) => z.endDate >= input.from && z.startDate <= input.to)
    .map((z) => {
      const start = z.startDate < input.from ? input.from : z.startDate;
      const end = z.endDate > input.to ? input.to : z.endDate;
      const x0 = x(start);
      // Een zone loopt t/m haar laatste dag: tot het begin van de dag erna.
      const x1 = Math.min(x(addDays(end, 1)), box.width - box.right);
      return {
        type: z.type,
        x: x0,
        width: Math.max(x1 - x0, 1),
        label: z.type === 'bulk' ? 'Bulk' : 'Cut',
      };
    });

  return {
    box,
    from: input.from,
    to: input.to,
    yTicks,
    xTicks,
    dots: points.map((p) => ({ ...p, x: x(p.date), y: y(p.value) })),
    linePath,
    line: linePts,
    zones,
  };
}

/** Dichtstbijzijnde dag met data bij een x-positie (voor de crosshair). */
export function nearestDate(model: ChartModel, px: number): string | null {
  const all = [...model.dots, ...model.line];
  let best: { date: string; d: number } | null = null;
  for (const p of all) {
    const d = Math.abs(p.x - px);
    if (!best || d < best.d) best = { date: p.date, d };
  }
  return best?.date ?? null;
}
