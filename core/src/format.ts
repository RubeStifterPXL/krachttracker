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

/**
 * Oefeningen met lichaamsgewicht (vaste seed-UUID's): 0 kg = geen extra gewicht. Eigen
 * oefeningen kunnen dit pas in 4b aangeven.
 */
const BODYWEIGHT_EXERCISES = new Set([
  'eac9230d-909b-44e4-ad1f-2b202c300553', // Pull-up
  'd76c18ee-e68a-4ca9-8a6a-b372f9c42125', // Dips
  'fecc507e-0bb4-40d3-aca2-8e61866ffc42', // Hanging leg raise
]);

export function isBodyweightExercise(exerciseId: string): boolean {
  return BODYWEIGHT_EXERCISES.has(exerciseId);
}

/** Belasting voor het logscherm: "LG", "+2,5 kg" (lichaamsgewicht) of "32,5 kg"; null = "—". */
export function formatLoad(kg: number | null, exerciseId: string): string {
  if (kg === null) return '—';
  if (!isBodyweightExercise(exerciseId)) return formatKg(kg);
  return kg === 0 ? 'LG' : `+${formatKg(kg)}`;
}
