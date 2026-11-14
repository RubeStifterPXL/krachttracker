import { formatDecimal } from './decimal';
import type { SetTarget } from './progression';
import type { RepRange } from './types';

/** "32 kg", "31,25 kg" — komma als decimaalteken. */
export function formatKg(kg: number): string {
  return `${formatDecimal(kg, 2)} kg`;
}

/** "6–10", of "8" als min en max gelijk zijn. */
export function formatRange(range: RepRange): string {
  return range.min === range.max ? String(range.min) : `${range.min}–${range.max}`;
}

/**
 * De enige regel die het logscherm per set toont: "S1 32 kg · 6–10".
 * Bewust zonder vorige reps. Zonder doelgewicht: "S1 — · 6–10".
 */
export function formatTargetLine(target: SetTarget): string {
  const weight = target.targetWeightKg === null ? '—' : formatKg(target.targetWeightKg);
  return `S${target.setNumber} ${weight} · ${formatRange(target.range)}`;
}
