import {
  isBodyweightExercise,
  nextTargets,
  parseRow,
  type ExerciseRow,
  type LoggedSet,
  type OutboxEntry,
  type RepRange,
  type SessionRow,
  type SetRow,
  type SetTarget,
} from '@fit/core';

/**
 * Logscherm (fase 4a), pure logica. Bewust GEEN vorige reps: alleen doelgewicht + range.
 * Opwarmsets (W1, W2, …) staan boven de werksets en tellen nergens mee (zoals in /core).
 */

/** Historie zoals de server ze ziet: alleen levende sets van levende, bekende sessies. */
export function toLoggedSets(
  sessions: readonly SessionRow[],
  sets: readonly SetRow[],
): LoggedSet[] {
  const started = new Map(
    sessions.filter((s) => s.deletedAt === null).map((s) => [s.id, s.startedAt]),
  );
  const out: LoggedSet[] = [];
  for (const s of sets) {
    const sessionStartedAt = started.get(s.sessionId);
    if (s.deletedAt === null && sessionStartedAt) out.push({ ...s, sessionStartedAt });
  }
  return out;
}

/** Doelen voor de lopende sessie: met de vorige sessies, zonder wat je vandaag al logde. */
export function targetsForSession(
  exercise: ExerciseRow,
  sessions: readonly SessionRow[],
  sets: readonly SetRow[],
  sessionId: string,
): SetTarget[] {
  const history = toLoggedSets(sessions, sets).filter(
    (s) => s.exerciseId === exercise.id && s.sessionId !== sessionId,
  );
  return nextTargets(exercise, history);
}

export interface Slot {
  readonly label: string;
  readonly isWarmup: boolean;
  readonly setNumber: number;
  readonly range: RepRange;
  /** Voorinvulling van het gewichtveld: doelgewicht (werkset) of leeg. Reps altijd leeg. */
  readonly defaultWeightKg: number | null;
  readonly logged?: SetRow;
}

/**
 * Slots van één oefening in de lopende sessie: W1..Wn (gelogd of extra toegevoegd), dan
 * S1..S{setCount} met het doelgewicht als standaard.
 */
export function slotsFor(
  exercise: ExerciseRow,
  setsInSession: readonly SetRow[],
  targets: readonly SetTarget[],
  extraWarmups: number,
): Slot[] {
  const mine = setsInSession.filter((s) => s.exerciseId === exercise.id && s.deletedAt === null);
  const warm = mine.filter((s) => s.isWarmup);
  const work = mine.filter((s) => !s.isWarmup);
  const warmCount = Math.max(...warm.map((s) => s.setNumber), 0) + extraWarmups;

  const slots: Slot[] = [];
  for (let n = 1; n <= warmCount; n++) {
    const logged = warm.find((s) => s.setNumber === n);
    slots.push({
      label: `W${n}`,
      isWarmup: true,
      setNumber: n,
      range: logged?.range ?? exercise.defaultRange,
      defaultWeightKg: null,
      ...(logged ? { logged } : {}),
    });
  }
  for (const t of targets) {
    const logged = work.find((s) => s.setNumber === t.setNumber);
    slots.push({
      label: `S${t.setNumber}`,
      isWarmup: false,
      setNumber: t.setNumber,
      range: logged?.range ?? t.range,
      // Lichaamsgewicht zonder doel: 0 = LG (geen extra gewicht) in plaats van leeg.
      defaultWeightKg: t.targetWeightKg ?? (isBodyweightExercise(exercise.id) ? 0 : null),
      ...(logged ? { logged } : {}),
    });
  }
  return slots;
}

export function nextWarmupNumber(slots: readonly Slot[]): number {
  return slots.filter((s) => s.isWarmup).length + 1;
}

/** +/– met de stapgrootte van de oefening; nooit onder 0; afgerond op 2 decimalen. */
export function stepWeight(value: number | null, dir: 1 | -1, stepKg: number): number {
  const next = (value ?? 0) + dir * stepKg;
  return Math.max(0, Math.round(next * 100) / 100);
}

export function startSession(input: {
  templateDayId: string;
  now: string;
  newId: () => string;
}): OutboxEntry {
  const row: SessionRow = {
    id: input.newId(),
    startedAt: input.now,
    templateDayId: input.templateDayId,
    note: null,
    updatedAt: input.now,
    deletedAt: null,
  };
  return { entity: 'sessions', row };
}

/** "Set klaar": set-rij bouwen en controleren (zelfde regels als de server). */
export function buildSet(input: {
  session: SessionRow;
  exercise: ExerciseRow;
  setNumber: number;
  isWarmup: boolean;
  range: RepRange;
  weightKg: number | null;
  reps: number | null;
  rir: number | null;
  note: string | null;
  now: string;
  newId: () => string;
  existingId?: string;
}): { ok: true; entry: OutboxEntry } | { ok: false; message: string } {
  if (input.weightKg === null) return { ok: false, message: 'Vul het gewicht in.' };
  if (input.reps === null) return { ok: false, message: 'Vul het aantal reps in.' };
  const note = input.note?.trim() || null;
  const row: SetRow = {
    id: input.existingId ?? input.newId(),
    sessionId: input.session.id,
    exerciseId: input.exercise.id,
    setNumber: input.setNumber,
    isWarmup: input.isWarmup,
    weightKg: input.weightKg,
    reps: input.reps,
    rir: input.isWarmup ? null : input.rir,
    note,
    range: input.range,
    updatedAt: input.now,
    deletedAt: null,
  };
  const parsed = parseRow('sets', row);
  if (!parsed.ok) {
    const issue = parsed.issues[0];
    const field = issue?.path?.startsWith('weight')
      ? 'Gewicht'
      : issue?.path?.startsWith('reps')
        ? 'Reps'
        : '';
    return {
      ok: false,
      message: `${field ? `${field} ongeldig: ` : ''}${issue?.message ?? 'ongeldige set.'}`,
    };
  }
  return { ok: true, entry: { entity: 'sets', row } };
}

/**
 * "Training afronden": een lege training (geen enkele levende set) krijgt een tombstone,
 * zodat ze niet als lege sessie in de historie blijft staan. Een halve training wordt gewoon
 * gesloten: alle sets staan al lokaal en in de outbox.
 */
export function finishPlan(
  session: SessionRow,
  setsInSession: readonly SetRow[],
  now: string,
): { entries: OutboxEntry[]; message: string } {
  const mine = setsInSession.filter((s) => s.sessionId === session.id && s.deletedAt === null);
  if (mine.length === 0) {
    return {
      entries: [{ entity: 'sessions', row: { ...session, updatedAt: now, deletedAt: now } }],
      message: 'Deze training heeft geen sets en wordt verwijderd.',
    };
  }
  const work = mine.filter((s) => !s.isWarmup).length;
  const warm = mine.length - work;
  return {
    entries: [],
    message: `Training afronden? ${work} werksets en ${warm} opwarmset${warm === 1 ? '' : 's'} zijn al opgeslagen.`,
  };
}
