import { APP_TIME_ZONE, isoWeekOf, toLocalDate, type LocalDate } from './dates';
import { canonicalHistory, workingSets } from './history';
import type { ExerciseConfig, LoggedSet } from './types';

export interface RepPr {
  readonly reps: number;
  readonly weightKg: number;
  /** De set waarin dit PR (voor het eerst) gehaald werd. */
  readonly setId: string;
  readonly date: LocalDate;
}

/**
 * PR's per EXACT aantal reps voor één oefening: het zwaarste gewicht ooit bij 1, 2, … reps.
 * Bij gelijk gewicht wint de vroegste set. Sets met 0 reps en opwarmsets tellen niet.
 */
export function prsByReps(
  exerciseId: string,
  history: Iterable<LoggedSet>,
  timeZone: string = APP_TIME_ZONE,
): RepPr[] {
  const best = new Map<number, LoggedSet>();
  for (const s of workingSets(canonicalHistory(history))) {
    if (s.exerciseId !== exerciseId || s.reps < 1) continue;
    const current = best.get(s.reps);
    // Historie is chronologisch: alleen een strikt zwaarder gewicht vervangt het PR.
    if (!current || s.weightKg > current.weightKg) best.set(s.reps, s);
  }
  return [...best.values()]
    .sort((a, b) => a.reps - b.reps)
    .map((s) => ({
      reps: s.reps,
      weightKg: s.weightKg,
      setId: s.id,
      date: toLocalDate(s.sessionStartedAt, timeZone),
    }));
}

export type MuscleMap = Readonly<
  Record<string, Pick<ExerciseConfig, 'primaryMuscles' | 'secondaryMuscles'>>
>;

/** ISO-week (ma–zo) waarin een sessie valt, gerekend in lokale tijd (Europe/Brussels). */
export function weekOfSession(sessionStartedAt: string, timeZone: string = APP_TIME_ZONE): string {
  return isoWeekOf(toLocalDate(sessionStartedAt, timeZone));
}

/**
 * Volume per spiergroep per ISO-week = aantal harde sets:
 * primaire spiergroep telt 1, secundaire 0,5. Elke gelogde WERKset met ≥ 1 rep is een harde
 * set; opwarmsets tellen niet.
 * Resultaat: week ('YYYY-Www') → spiergroep → sets.
 */
export function volumeByWeek(
  history: Iterable<LoggedSet>,
  muscles: MuscleMap,
  timeZone: string = APP_TIME_ZONE,
): Map<string, Map<string, number>> {
  const weeks = new Map<string, Map<string, number>>();
  for (const s of workingSets(canonicalHistory(history))) {
    if (s.reps < 1) continue;
    const info = muscles[s.exerciseId];
    if (!info) continue;

    const week = weekOfSession(s.sessionStartedAt, timeZone);
    let totals = weeks.get(week);
    if (!totals) weeks.set(week, (totals = new Map()));

    const primary = new Set(info.primaryMuscles);
    for (const m of primary) totals.set(m, (totals.get(m) ?? 0) + 1);
    for (const m of new Set(info.secondaryMuscles)) {
      if (!primary.has(m)) totals.set(m, (totals.get(m) ?? 0) + 0.5);
    }
  }
  return weeks;
}

/** Volume voor één ISO-week, bv. '2026-W47'. Spiergroepen zonder sets ontbreken. */
export function weeklyVolume(
  history: Iterable<LoggedSet>,
  muscles: MuscleMap,
  week: string,
  timeZone: string = APP_TIME_ZONE,
): Record<string, number> {
  const totals = volumeByWeek(history, muscles, timeZone).get(week);
  return totals ? Object.fromEntries([...totals].sort(([a], [b]) => (a < b ? -1 : 1))) : {};
}
