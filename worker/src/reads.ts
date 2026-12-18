import {
  addDays,
  canonicalHistory,
  formatTargetLine,
  isoWeekOf,
  isoWeekRange,
  movingAverage7,
  nextTargets,
  phaseProgress,
  phaseZones,
  prsByReps,
  toLocalDate,
  weeklyVolume,
  type ExerciseRow,
  type LoggedSet,
  type MuscleMap,
  type TemplateDayRow,
} from '@fit/core';
import { listLive, loadLoggedSets } from './db/queries';

/**
 * Leesmodellen, gedeeld door de REST-API (de app) en de MCP-server (Claude). Alleen
 * `db.prepare(...)` met SELECT: werkt dus ook op readOnlyDb. Alle afgeleide waarden komen
 * uit /core, zodat app en Claude exact hetzelfde antwoord geven.
 */

export type Found<T> =
  { kind: 'one'; item: T } | { kind: 'many'; candidates: T[] } | { kind: 'none' };

/**
 * Zoeken op id of naam (hoofdletterongevoelig): exact id → exacte naam → deel van de naam.
 * `names` geeft per item de namen waarop gezocht wordt (bv. "Push" en "PPL Push").
 */
export function findByName<T extends { id: string }>(
  items: readonly T[],
  query: string,
  names: (item: T) => string[],
): Found<T> {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const pick = (list: T[]): Found<T> | null =>
    list.length === 1 && list[0]
      ? { kind: 'one', item: list[0] }
      : list.length > 1
        ? { kind: 'many', candidates: list }
        : null;
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  return (
    pick(items.filter((i) => i.id === query.trim())) ??
    pick(items.filter((i) => names(i).some((n) => norm(n) === q))) ??
    pick(items.filter((i) => q !== '' && names(i).some((n) => norm(n).includes(q)))) ?? {
      kind: 'none',
    }
  );
}

export function today(): string {
  return toLocalDate(new Date().toISOString());
}

/** Standaard: de laatste `days` dagen t/m vandaag (Brussel). */
export function resolveRange(
  q: { from?: string | undefined; to?: string | undefined },
  days = 90,
): { from: string; to: string } {
  const to = q.to ?? today();
  const from = q.from ?? addDays(to, -days);
  return { from, to };
}

export function targetsFor(exercise: ExerciseRow, history: readonly LoggedSet[]) {
  return nextTargets(exercise, history).map((t) => ({ ...t, line: formatTargetLine(t) }));
}

function setView(s: LoggedSet) {
  return {
    id: s.id,
    label: `${s.isWarmup ? 'W' : 'S'}${s.setNumber}`,
    setNumber: s.setNumber,
    isWarmup: s.isWarmup,
    weightKg: s.weightKg,
    reps: s.reps,
    rir: s.rir,
    note: s.note,
    range: s.range,
  };
}

/** Historie per sessie (nieuwste eerst), mét reps en opwarmsets — niet voor het logscherm. */
export async function exerciseHistory(db: D1Database, exercise: ExerciseRow) {
  const sets = canonicalHistory(await loadLoggedSets(db, { exerciseIds: [exercise.id] }));
  const sessions = new Map<
    string,
    { sessionId: string; startedAt: string; date: string; sets: ReturnType<typeof setView>[] }
  >();
  for (const s of sets) {
    let entry = sessions.get(s.sessionId);
    if (!entry) {
      entry = {
        sessionId: s.sessionId,
        startedAt: s.sessionStartedAt,
        date: toLocalDate(s.sessionStartedAt),
        sets: [],
      };
      sessions.set(s.sessionId, entry);
    }
    entry.sets.push(setView(s));
  }
  return {
    exercise: { id: exercise.id, name: exercise.name },
    sessions: [...sessions.values()].reverse(),
  };
}

export async function exerciseTargets(db: D1Database, exercise: ExerciseRow) {
  const history = await loadLoggedSets(db, { exerciseIds: [exercise.id] });
  return {
    exercise: { id: exercise.id, name: exercise.name },
    targets: targetsFor(exercise, history),
  };
}

export async function exercisePrs(db: D1Database, exercise: ExerciseRow) {
  const history = await loadLoggedSets(db, { exerciseIds: [exercise.id] });
  return {
    exercise: { id: exercise.id, name: exercise.name },
    prs: prsByReps(exercise.id, history),
  };
}

/** Doelen voor alle oefeningen van een sjabloondag, in de volgorde van die dag. */
export async function templateDayTargets(db: D1Database, day: TemplateDayRow) {
  const exercises = await listLive(db, 'exercises', 'AND id IN (SELECT value FROM json_each(?1))', [
    JSON.stringify(day.exerciseIds),
  ]);
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const history = await loadLoggedSets(db, { exerciseIds: day.exerciseIds });
  return {
    day: { id: day.id, name: day.name, templateId: day.templateId },
    exercises: day.exerciseIds.flatMap((id) => {
      const exercise = byId.get(id);
      return exercise
        ? [{ id: exercise.id, name: exercise.name, targets: targetsFor(exercise, history) }]
        : [];
    }),
  };
}

/** 'YYYY-Www' dat /core aanvaardt. */
export function isValidIsoWeek(week: string): boolean {
  try {
    isoWeekRange(week);
    return true;
  } catch {
    return false;
  }
}

/** Harde sets per spiergroep in een ISO-week (ma–zo, Brussel). Gooit bij een ongeldige week. */
export async function weekVolume(db: D1Database, week: string = isoWeekOf(today())) {
  const range = isoWeekRange(week);
  // Ruime UTC-grenzen; /core bepaalt de week exact in Brusselse tijd.
  const sets = await loadLoggedSets(db, {
    startedFrom: `${addDays(range.start, -1)}T00:00:00.000Z`,
    startedBefore: `${addDays(range.end, 2)}T00:00:00.000Z`,
  });
  const exercises = await listLive(db, 'exercises');
  const muscles: MuscleMap = Object.fromEntries(exercises.map((e) => [e.id, e]));
  return { week, ...range, volume: weeklyVolume(sets, muscles, week) };
}

export async function bodyweightRange(db: D1Database, from: string, to: string) {
  // 6 dagen extra zodat het 7-daags gemiddelde op `from` ook klopt.
  const rows = await listLive(db, 'bodyweight', 'AND date >= ?1 AND date <= ?2', [
    addDays(from, -6),
    to,
  ]);
  const points = movingAverage7(rows).filter((p) => p.date >= from);
  return { from, to, points };
}

export async function phasesWithProgress(db: D1Database, onDate: string = today()) {
  const [phases, weights] = await Promise.all([listLive(db, 'phases'), listLive(db, 'bodyweight')]);
  return phaseZones(phases, onDate).map((zone) => ({
    ...zone,
    progress: phaseProgress(zone, weights),
  }));
}

export async function measurementsRange(db: D1Database, from: string, to: string, site?: string) {
  const binds: unknown[] = [from, to];
  let where = 'AND date >= ?1 AND date <= ?2';
  if (site) {
    binds.push(site);
    where += ' AND site = ?3';
  }
  const rows = await listLive(db, 'measurements', `${where} ORDER BY date, site`, binds);
  return { from, to, measurements: rows };
}

/**
 * Trainingen (sessies met hun sets) waarvan de lokale startdatum (Brussel) in [from, to]
 * valt, oudste eerst. Per oefening de sets in historie-volgorde (W1…, S1…).
 */
export async function workoutsRange(db: D1Database, from: string, to: string) {
  const startedFrom = `${addDays(from, -1)}T00:00:00.000Z`;
  const startedBefore = `${addDays(to, 2)}T00:00:00.000Z`;
  const [sessions, sets, exercises, days] = await Promise.all([
    listLive(db, 'sessions', 'AND started_at >= ?1 AND started_at < ?2', [
      startedFrom,
      startedBefore,
    ]),
    loadLoggedSets(db, { startedFrom, startedBefore }),
    listLive(db, 'exercises'),
    listLive(db, 'templateDays'),
  ]);
  const names = new Map(exercises.map((e) => [e.id, e.name]));
  const dayNames = new Map(days.map((d) => [d.id, d.name]));
  const bySession = new Map<string, LoggedSet[]>();
  for (const s of canonicalHistory(sets)) {
    const list = bySession.get(s.sessionId) ?? [];
    list.push(s);
    bySession.set(s.sessionId, list);
  }

  const workouts = sessions
    .map((session) => ({ session, date: toLocalDate(session.startedAt) }))
    .filter(({ date }) => date >= from && date <= to)
    .sort((a, b) => (a.session.startedAt < b.session.startedAt ? -1 : 1))
    .map(({ session, date }) => {
      const exercisesInSession = new Map<string, LoggedSet[]>();
      for (const s of bySession.get(session.id) ?? []) {
        const list = exercisesInSession.get(s.exerciseId) ?? [];
        list.push(s);
        exercisesInSession.set(s.exerciseId, list);
      }
      return {
        sessionId: session.id,
        date,
        startedAt: session.startedAt,
        templateDay: session.templateDayId
          ? { id: session.templateDayId, name: dayNames.get(session.templateDayId) ?? null }
          : null,
        note: session.note,
        exercises: [...exercisesInSession].map(([id, list]) => ({
          id,
          name: names.get(id) ?? null,
          sets: list.map(setView),
        })),
      };
    });
  return { from, to, workouts };
}
