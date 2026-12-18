import {
  parseDecimal,
  parseRow,
  validateExerciseConfig,
  type ExerciseRow,
  type OutboxEntry,
  type RepRange,
  type TemplateDayRow,
} from '@fit/core';

/**
 * Oefeningen beheren (fase 4b), puur. Eén editor voor eigen én seed-oefeningen: naam,
 * stapgrootte, aantal sets, rep-range (toggle "zelfde range voor alle sets", anders per
 * set), startgewicht en spiergroepen. Alles hoort bij de OEFENING en geldt dus in alle
 * sjablonen (CLAUDE.md). Een gewijzigde range geldt vanaf de volgende sessie: elke gelogde
 * set bewaart de range die toen gold, en de progressie ziet de wijziging aan die snapshot.
 */
export interface ExerciseDraft {
  readonly name: string;
  readonly incrementKg: number;
  readonly setCount: number;
  readonly sameRange: boolean;
  readonly defaultRange: RepRange;
  /** Sleutel = setnummer (1-based) als tekst. */
  readonly setRanges: Readonly<Record<string, RepRange>>;
  /** Tekst uit het invoerveld (komma of punt); leeg = geen startgewicht. */
  readonly startWeight: string;
  readonly primary: readonly string[];
  readonly secondary: readonly string[];
}

export const MAX_SETS = 10;

export function draftFrom(ex: ExerciseRow | null, name = ''): ExerciseDraft {
  if (!ex) {
    return {
      name,
      incrementKg: 2.5,
      setCount: 2,
      sameRange: true,
      defaultRange: { min: 6, max: 10 },
      setRanges: {},
      startWeight: '',
      primary: [],
      secondary: [],
    };
  }
  return {
    name: ex.name,
    incrementKg: ex.incrementKg,
    setCount: ex.setCount,
    sameRange: ex.sameRangeForAllSets,
    defaultRange: ex.defaultRange,
    setRanges: ex.setRanges,
    startWeight: ex.startWeightKg === null ? '' : String(ex.startWeightKg).replace('.', ','),
    primary: ex.primaryMuscles,
    secondary: ex.secondaryMuscles,
  };
}

/** Range van set n zoals de editor ze toont: eigen range, anders de standaardrange. */
export const rangeOf = (d: ExerciseDraft, n: number): RepRange =>
  d.setRanges[String(n)] ?? d.defaultRange;

export function buildExercise(input: {
  draft: ExerciseDraft;
  existing: ExerciseRow | null;
  all: readonly ExerciseRow[];
  now: string;
  newId: () => string;
}): { ok: true; row: ExerciseRow } | { ok: false; message: string } {
  const d = input.draft;
  const name = d.name.trim().replace(/\s+/g, ' ');
  if (!name) return { ok: false, message: 'Geef de oefening een naam.' };
  if (name.length > 100) return { ok: false, message: 'Naam: max. 100 tekens.' };
  const clash = input.all.find(
    (e) =>
      e.deletedAt === null &&
      e.id !== input.existing?.id &&
      e.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (clash) return { ok: false, message: `Er bestaat al een oefening "${clash.name}".` };

  if (!Number.isInteger(d.setCount) || d.setCount < 1 || d.setCount > MAX_SETS) {
    return { ok: false, message: `Aantal sets: 1 tot ${MAX_SETS}.` };
  }

  let startWeightKg: number | null = null;
  if (d.startWeight.trim() !== '') {
    const n = parseDecimal(d.startWeight);
    if (n === null || n < 0 || n > 1000) {
      return { ok: false, message: 'Startgewicht: een getal ≥ 0 (komma of punt), of leeg.' };
    }
    startWeightKg = n;
  }

  const primary = [...new Set(d.primary.map((m) => m.trim()).filter(Boolean))];
  const secondary = [
    ...new Set(d.secondary.map((m) => m.trim()).filter((m) => m && !primary.includes(m))),
  ];

  // Toggle aan: geen eigen ranges. Uit: voor ELKE set een range (eigen of de standaard),
  // en niets voor sets die niet (meer) bestaan.
  const setRanges: Record<string, RepRange> = {};
  if (!d.sameRange) {
    for (let n = 1; n <= d.setCount; n++) setRanges[String(n)] = rangeOf(d, n);
  }

  const row: ExerciseRow = {
    id: input.existing?.id ?? input.newId(),
    name,
    incrementKg: d.incrementKg,
    setCount: d.setCount,
    defaultRange: d.defaultRange,
    sameRangeForAllSets: d.sameRange,
    setRanges,
    startWeightKg,
    primaryMuscles: primary,
    secondaryMuscles: secondary,
    updatedAt: input.now,
    deletedAt: null,
  };
  const check = validateExerciseConfig(row);
  if (!check.ok) return { ok: false, message: check.issues[0]?.message ?? 'Ongeldig.' };
  const parsed = parseRow('exercises', row);
  if (!parsed.ok) return { ok: false, message: parsed.issues[0]?.message ?? 'Ongeldig.' };
  return { ok: true, row };
}

/**
 * Oefening verwijderen: tombstone + van elke sjabloondag halen. Gelogde sets blijven
 * bestaan (feiten), maar de oefening verschijnt nergens meer.
 */
export function deleteExercise(
  ex: ExerciseRow,
  days: readonly TemplateDayRow[],
  now: string,
): OutboxEntry[] {
  const entries: OutboxEntry[] = [
    { entity: 'exercises', row: { ...ex, updatedAt: now, deletedAt: now } },
  ];
  for (const day of days) {
    if (day.deletedAt === null && day.exerciseIds.includes(ex.id)) {
      entries.push({
        entity: 'templateDays',
        row: { ...day, exerciseIds: day.exerciseIds.filter((id) => id !== ex.id), updatedAt: now },
      });
    }
  }
  return entries;
}

/** Alle spiergroepen die al voorkomen (seed + eigen), alfabetisch. */
export function knownMuscles(exercises: readonly ExerciseRow[]): string[] {
  const all = new Set<string>();
  for (const e of exercises) {
    if (e.deletedAt !== null) continue;
    for (const m of [...e.primaryMuscles, ...e.secondaryMuscles]) all.add(m);
  }
  return [...all].sort((a, b) => a.localeCompare(b));
}
