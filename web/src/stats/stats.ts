import {
  addDays,
  canonicalHistory,
  isoWeekOf,
  isoWeekRange,
  prsByReps,
  toLocalDate,
  weeklyVolume,
  type ExerciseRow,
  type LoggedSet,
  type MuscleMap,
  type RepPr,
  type RepRange,
  type SessionRow,
  type SetRow,
} from '@fit/core';
import { toLoggedSets } from '../log/workout';

/**
 * Historie, PR's en weekvolume (fase 4c), puur. Dit is de plek waar vorige reps WEL te
 * zien zijn; het logscherm toont ze bewust niet (CLAUDE.md). Alles via /core, dus
 * dezelfde uitkomst als de server en de MCP-tools.
 */
export interface HistorySet {
  readonly id: string;
  readonly label: string;
  readonly isWarmup: boolean;
  readonly weightKg: number;
  readonly reps: number;
  readonly rir: number | null;
  readonly note: string | null;
  readonly range: RepRange;
  /** Deze set houdt (nu) het PR voor dit aantal reps. */
  readonly pr: boolean;
}

export interface HistorySession {
  readonly sessionId: string;
  readonly date: string;
  readonly sets: HistorySet[];
}

/** Sessies van één oefening, nieuwste eerst; opwarmsets (W) vóór werksets (S). */
export function exerciseHistory(
  exerciseId: string,
  sessions: readonly SessionRow[],
  sets: readonly SetRow[],
): { sessions: HistorySession[]; prs: RepPr[] } {
  const history = canonicalHistory(
    toLoggedSets(sessions, sets).filter((s) => s.exerciseId === exerciseId),
  );
  const prs = prsByReps(exerciseId, history);
  const prSets = new Set(prs.map((p) => p.setId));
  const bySession = new Map<string, HistorySession>();
  for (const s of history) {
    let entry = bySession.get(s.sessionId);
    if (!entry) {
      entry = { sessionId: s.sessionId, date: toLocalDate(s.sessionStartedAt), sets: [] };
      bySession.set(s.sessionId, entry);
    }
    entry.sets.push({
      id: s.id,
      label: `${s.isWarmup ? 'W' : 'S'}${s.setNumber}`,
      isWarmup: s.isWarmup,
      weightKg: s.weightKg,
      reps: s.reps,
      rir: s.rir,
      note: s.note,
      range: s.range,
      pr: prSets.has(s.id),
    });
  }
  return { sessions: [...bySession.values()].reverse(), prs };
}

/** Oefeningen met historie eerst (meest recent getraind bovenaan), daarna de rest op naam. */
export function exercisesByRecency(
  exercises: readonly ExerciseRow[],
  sessions: readonly SessionRow[],
  sets: readonly SetRow[],
): { exercise: ExerciseRow; lastDate: string | null }[] {
  const last = new Map<string, string>();
  for (const s of toLoggedSets(sessions, sets)) {
    if (s.isWarmup) continue;
    const prev = last.get(s.exerciseId);
    if (!prev || s.sessionStartedAt > prev) last.set(s.exerciseId, s.sessionStartedAt);
  }
  return exercises
    .filter((e) => e.deletedAt === null)
    .map((exercise) => {
      const at = last.get(exercise.id);
      return { exercise, lastDate: at ? toLocalDate(at) : null };
    })
    .sort((a, b) =>
      a.lastDate && b.lastDate
        ? a.lastDate < b.lastDate
          ? 1
          : a.lastDate > b.lastDate
            ? -1
            : a.exercise.name.localeCompare(b.exercise.name)
        : a.lastDate
          ? -1
          : b.lastDate
            ? 1
            : a.exercise.name.localeCompare(b.exercise.name),
    );
}

/** ISO-week verschuiven met n weken (n mag negatief zijn). */
export function shiftWeek(week: string, n: number): string {
  return isoWeekOf(addDays(isoWeekRange(week).start, 7 * n));
}

export interface VolumeRow {
  readonly muscle: string;
  readonly sets: number;
}

/** Harde sets per spiergroep in een ISO-week (ma–zo, Brussel), grootste eerst. */
export function weekVolume(
  week: string,
  exercises: readonly ExerciseRow[],
  sessions: readonly SessionRow[],
  sets: readonly SetRow[],
): VolumeRow[] {
  const muscles: MuscleMap = Object.fromEntries(exercises.map((e) => [e.id, e]));
  const history: LoggedSet[] = toLoggedSets(sessions, sets);
  return Object.entries(weeklyVolume(history, muscles, week))
    .map(([muscle, n]) => ({ muscle, sets: n }))
    .sort((a, b) => b.sets - a.sets || a.muscle.localeCompare(b.muscle));
}
