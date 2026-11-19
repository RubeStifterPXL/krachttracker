import type { ExerciseConfig, RepRange, Result, ValidationIssue } from './types';

function issue(path: string, code: string, message: string): ValidationIssue {
  return { path, code, message };
}

function result<T>(value: T, issues: ValidationIssue[]): Result<T> {
  return issues.length === 0 ? { ok: true, value } : { ok: false, issues };
}

export function rangeIssues(range: RepRange, path: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!Number.isInteger(range.min) || range.min < 1) {
    issues.push(
      issue(`${path}.min`, 'range_min_invalid', 'rep_min moet een geheel getal ≥ 1 zijn.'),
    );
  }
  if (!Number.isInteger(range.max) || range.max < 1) {
    issues.push(
      issue(`${path}.max`, 'range_max_invalid', 'rep_max moet een geheel getal ≥ 1 zijn.'),
    );
  }
  if (issues.length === 0 && range.min > range.max) {
    issues.push(issue(path, 'range_inverted', 'rep_min mag niet groter zijn dan rep_max.'));
  }
  return issues;
}

export function validateExerciseConfig(config: ExerciseConfig): Result<ExerciseConfig> {
  const issues: ValidationIssue[] = [];
  // Stapgrootte voor progressie én de +/–-knoppen: > 0 en max. 2 decimalen (1 / 1,25 / 2,5 …).
  if (
    !Number.isFinite(config.incrementKg) ||
    config.incrementKg <= 0 ||
    Math.abs(config.incrementKg * 100 - Math.round(config.incrementKg * 100)) > 1e-9
  ) {
    issues.push(
      issue(
        'incrementKg',
        'increment_invalid',
        'De stap moet groter dan 0 zijn, met max. 2 decimalen.',
      ),
    );
  }
  if (!Number.isInteger(config.setCount) || config.setCount < 1) {
    issues.push(
      issue('setCount', 'set_count_invalid', 'Aantal sets moet een geheel getal ≥ 1 zijn.'),
    );
  }
  issues.push(...rangeIssues(config.defaultRange, 'defaultRange'));
  for (const [n, range] of Object.entries(config.setRanges ?? {})) {
    if (!Number.isInteger(Number(n)) || Number(n) < 1) {
      issues.push(issue(`setRanges.${n}`, 'set_number_invalid', 'Setnummer moet ≥ 1 zijn.'));
    }
    issues.push(...rangeIssues(range, `setRanges.${n}`));
  }
  const start = config.startWeightKg;
  if (start !== undefined && start !== null && !(Number.isFinite(start) && start >= 0)) {
    issues.push(issue('startWeightKg', 'weight_invalid', 'Startgewicht moet ≥ 0 zijn.'));
  }
  if (config.primaryMuscles.length === 0) {
    issues.push(
      issue('primaryMuscles', 'primary_muscle_required', 'Kies minstens 1 primaire spiergroep.'),
    );
  }
  return result(config, issues);
}

export interface SetInput {
  readonly setNumber: number;
  readonly weightKg: number;
  readonly reps: number;
  readonly rir?: number | null;
  /** Ontbreekt = werkset. */
  readonly isWarmup?: boolean;
}

export function setIssues(set: SetInput, path: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!Number.isInteger(set.setNumber) || set.setNumber < 1) {
    issues.push(issue(`${path}.setNumber`, 'set_number_invalid', 'Setnummer moet ≥ 1 zijn.'));
  }
  if (!Number.isFinite(set.weightKg) || set.weightKg < 0) {
    issues.push(issue(`${path}.weightKg`, 'weight_invalid', 'Gewicht moet ≥ 0 kg zijn.'));
  }
  if (!Number.isInteger(set.reps) || set.reps < 0) {
    issues.push(issue(`${path}.reps`, 'reps_invalid', 'Reps moet een geheel getal ≥ 0 zijn.'));
  }
  const rir = set.rir;
  if (rir !== undefined && rir !== null && (!Number.isInteger(rir) || rir < 0 || rir > 10)) {
    issues.push(
      issue(`${path}.rir`, 'rir_invalid', 'RIR moet leeg zijn of een geheel getal 0–10.'),
    );
  }
  return issues;
}

export interface SessionDraft {
  readonly exercises: readonly {
    readonly exerciseId: string;
    readonly sets: readonly SetInput[];
  }[];
}

/**
 * Valideert een sessie als geheel. In v1 mag een oefening maar één keer per sessie
 * voorkomen, en elk setnummer maar één keer per oefening. Opwarmsets en werksets hebben
 * elk hun eigen nummering: W1 en S1 mogen naast elkaar bestaan.
 */
export function validateSessionDraft<T extends SessionDraft>(session: T): Result<T> {
  const issues: ValidationIssue[] = [];
  const seenExercises = new Set<string>();

  session.exercises.forEach((entry, i) => {
    const path = `exercises[${i}]`;
    if (seenExercises.has(entry.exerciseId)) {
      issues.push(
        issue(
          path,
          'exercise_twice_in_session',
          'Een oefening mag maar één keer per sessie voorkomen.',
        ),
      );
    }
    seenExercises.add(entry.exerciseId);

    const seenSets = new Set<string>();
    entry.sets.forEach((set, j) => {
      const setPath = `${path}.sets[${j}]`;
      issues.push(...setIssues(set, setPath));
      const key = `${set.isWarmup ? 'W' : 'S'}${set.setNumber}`;
      if (seenSets.has(key)) {
        issues.push(issue(setPath, 'set_number_twice', `Set ${key} is al gelogd.`));
      }
      seenSets.add(key);
    });
  });

  return result(session, issues);
}

/** Mag `exerciseId` nog aan de sessie toegevoegd worden? (v1: max. 1x per sessie) */
export function canAddExerciseToSession(
  exerciseIdsInSession: Iterable<string>,
  exerciseId: string,
): boolean {
  for (const id of exerciseIdsInSession) if (id === exerciseId) return false;
  return true;
}
