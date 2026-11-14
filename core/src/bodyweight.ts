import { addDays, diffDays, type LocalDate } from './dates';
import { roundTo } from './number';

export interface WeightEntry {
  readonly date: LocalDate;
  readonly kg: number;
  /** ISO-8601 UTC; bij twee metingen op dezelfde dag wint de nieuwste. */
  readonly updatedAt?: string;
  /** Tombstone: verwijderde metingen tellen niet mee. */
  readonly deletedAt?: string | null;
}

export interface WeightPoint {
  readonly date: LocalDate;
  readonly kg: number;
  /** Gemiddelde van alle metingen in [date − 6 dagen, date]. Ontbrekende dagen tellen niet mee. */
  readonly avg7: number;
  /** Aantal metingen in dat venster (1–7). */
  readonly samples: number;
}

/**
 * Eén meting per dag (nieuwste `updatedAt` wint), oplopend op datum. Verwijderde metingen
 * vallen eerst weg, zodat een tombstone nooit een nieuwere meting op dezelfde dag verdringt.
 */
function normalize(entries: Iterable<WeightEntry>): WeightEntry[] {
  const byDate = new Map<LocalDate, WeightEntry>();
  for (const e of entries) {
    if (e.deletedAt) continue;
    const existing = byDate.get(e.date);
    if (
      !existing ||
      (e.updatedAt ?? '') > (existing.updatedAt ?? '') ||
      ((e.updatedAt ?? '') === (existing.updatedAt ?? '') && e.kg > existing.kg)
    ) {
      byDate.set(e.date, e);
    }
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * 7-daags voortschrijdend gemiddelde over KALENDERdagen: voor elke dag met een meting het
 * gemiddelde van de metingen van die dag en de 6 dagen ervoor.
 */
export function movingAverage7(entries: Iterable<WeightEntry>): WeightPoint[] {
  const sorted = normalize(entries);
  const points: WeightPoint[] = [];
  let from = 0;
  let sum = 0;

  sorted.forEach((entry, i) => {
    sum += entry.kg;
    const windowStart = addDays(entry.date, -6);
    while ((sorted[from] as WeightEntry).date < windowStart) {
      sum -= (sorted[from] as WeightEntry).kg;
      from++;
    }
    const samples = i - from + 1;
    points.push({ date: entry.date, kg: entry.kg, avg7: roundTo(sum / samples, 2), samples });
  });
  return points;
}

export type PhaseType = 'bulk' | 'cut';

export interface Phase {
  readonly id: string;
  readonly type: PhaseType;
  readonly startDate: LocalDate;
  readonly targetKg?: number | null;
}

export interface PhaseZone extends Phase {
  /** Laatste dag van de fase (inclusief): de dag vóór de volgende fase, of `today`. */
  readonly endDate: LocalDate;
  /** true voor de fase die nu loopt. */
  readonly current: boolean;
}

/**
 * Zones voor de gewichtsgrafiek. Een fase loopt tot de dag vóór de start van de volgende;
 * de laatste loopt tot `today`. Fases die na `today` starten worden weggelaten.
 */
export function phaseZones(phases: Iterable<Phase>, today: LocalDate): PhaseZone[] {
  const sorted = [...phases]
    .filter((p) => p.startDate <= today)
    .sort((a, b) =>
      a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : a.id < b.id ? -1 : 1,
    );
  return sorted.map((phase, i) => {
    const next = sorted[i + 1];
    return {
      ...phase,
      endDate: next ? addDays(next.startDate, -1) : today,
      current: !next,
    };
  });
}

export interface PhaseProgress {
  readonly phase: PhaseZone;
  /** 7-daags gemiddelde op de eerste meting in de fase (≈ gewicht bij de start). */
  readonly startAvgKg: number;
  /** 7-daags gemiddelde op de laatste meting in de fase. */
  readonly currentAvgKg: number;
  readonly changeKg: number;
  /** Dagen tussen eerste en laatste meting in de fase. */
  readonly days: number;
  /** Gewichtsverandering per week sinds de start; null bij minder dan 7 dagen data. */
  readonly kgPerWeek: number | null;
  /** Nog te gaan tot het doelgewicht (positief = moet nog omhoog); null zonder doel. */
  readonly remainingKg: number | null;
  /**
   * Beweegt het gemiddelde in de richting van de fase (bulk: omhoog, cut: omlaag)?
   * null zolang `kgPerWeek` onbekend is.
   */
  readonly onTrack: boolean | null;
  /** Weken tot het doel aan het huidige tempo; null zonder doel, of als het tempo de verkeerde kant op gaat. */
  readonly weeksToTarget: number | null;
}

/** Minimum aantal dagen data voordat een tempo per week zinvol is. */
export const MIN_DAYS_FOR_RATE = 7;

/**
 * Voortgang van één fase, berekend op het 7-daags gemiddelde (niet op losse metingen).
 * Geeft null als er in de fase geen enkele meting is.
 */
export function phaseProgress(
  zone: PhaseZone,
  entries: Iterable<WeightEntry>,
): PhaseProgress | null {
  const inPhase = movingAverage7(entries).filter(
    (p) => p.date >= zone.startDate && p.date <= zone.endDate,
  );
  const first = inPhase[0];
  const last = inPhase[inPhase.length - 1];
  if (!first || !last) return null;

  const days = diffDays(first.date, last.date);
  const changeKg = roundTo(last.avg7 - first.avg7, 2);
  const kgPerWeek = days >= MIN_DAYS_FOR_RATE ? roundTo((changeKg / days) * 7, 2) : null;

  const target = zone.targetKg ?? null;
  const remainingKg = target === null ? null : roundTo(target - last.avg7, 2);

  const onTrack = kgPerWeek === null ? null : zone.type === 'bulk' ? kgPerWeek > 0 : kgPerWeek < 0;

  let weeksToTarget: number | null = null;
  if (remainingKg !== null && kgPerWeek !== null) {
    if (remainingKg === 0) weeksToTarget = 0;
    else if (kgPerWeek !== 0 && Math.sign(remainingKg) === Math.sign(kgPerWeek)) {
      weeksToTarget = roundTo(remainingKg / kgPerWeek, 1);
    }
  }

  return {
    phase: zone,
    startAvgKg: first.avg7,
    currentAvgKg: last.avg7,
    changeKg,
    days,
    kgPerWeek,
    remainingKg,
    onTrack,
    weeksToTarget,
  };
}
