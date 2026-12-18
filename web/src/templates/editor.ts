import {
  validateExerciseConfig,
  type ExerciseRow,
  type OutboxEntry,
  type TemplateDayRow,
  type TemplateRow,
  type ValidationIssue,
} from '@fit/core';

/**
 * Minimale sjablooneditor (fase 4a). Puur: geeft de rijen terug die de UI via writeRows
 * opslaat. Bewust NIET (4b): herschikken, verwijderen, range per set, startgewicht, kopiëren.
 *
 * Sets en rep-range horen bij de OEFENING en gelden dus in alle sjablonen (CLAUDE.md).
 */
export const DEFAULT_TEMPLATE_NAME = 'Mijn schema';

const live = <T extends { deletedAt: string | null }>(rows: readonly T[]) =>
  rows.filter((r) => r.deletedAt === null);

export function createDay(input: {
  templates: readonly TemplateRow[];
  days: readonly TemplateDayRow[];
  name: string;
  now: string;
  newId: () => string;
}): { ok: true; entries: OutboxEntry[] } | { ok: false; message: string } {
  const name = input.name.trim();
  if (!name) return { ok: false, message: 'Geef de dag een naam.' };
  if (name.length > 100) return { ok: false, message: 'Naam is te lang (max. 100 tekens).' };

  const entries: OutboxEntry[] = [];
  let template = live(input.templates)[0];
  if (!template) {
    template = {
      id: input.newId(),
      name: DEFAULT_TEMPLATE_NAME,
      updatedAt: input.now,
      deletedAt: null,
    };
    entries.push({ entity: 'templates', row: template });
  }
  const position = live(input.days).filter((d) => d.templateId === template.id).length;
  const day: TemplateDayRow = {
    id: input.newId(),
    templateId: template.id,
    name,
    position,
    exerciseIds: [],
    updatedAt: input.now,
    deletedAt: null,
  };
  entries.push({ entity: 'templateDays', row: day });
  return { ok: true, entries };
}

/** Achteraan toevoegen; null als de oefening al op deze dag staat (max. 1x per sessie). */
export function addExercise(
  day: TemplateDayRow,
  exerciseId: string,
  now: string,
): TemplateDayRow | null {
  if (day.exerciseIds.includes(exerciseId)) return null;
  return { ...day, exerciseIds: [...day.exerciseIds, exerciseId], updatedAt: now };
}

/**
 * Oefening van deze dag halen (na bevestiging in de UI). Wijzigt alleen de dag-rij
 * (exerciseIds + updatedAt, last-write-wins); de oefening zelf en haar historie blijven.
 * Null als de oefening niet op deze dag staat.
 */
export function removeExercise(
  day: TemplateDayRow,
  exerciseId: string,
  now: string,
): TemplateDayRow | null {
  if (!day.exerciseIds.includes(exerciseId)) return null;
  return { ...day, exerciseIds: day.exerciseIds.filter((id) => id !== exerciseId), updatedAt: now };
}

/** Sets, één rep-range en de stapgrootte van de oefening (gelden in ALLE sjablonen). */
export function setExerciseSets(
  exercise: ExerciseRow,
  input: { setCount: number; min: number; max: number; incrementKg?: number },
  now: string,
): { ok: true; row: ExerciseRow } | { ok: false; issues: readonly ValidationIssue[] } {
  const row: ExerciseRow = {
    ...exercise,
    setCount: input.setCount,
    incrementKg: input.incrementKg ?? exercise.incrementKg,
    defaultRange: { min: input.min, max: input.max },
    sameRangeForAllSets: true,
    setRanges: {},
    updatedAt: now,
  };
  const check = validateExerciseConfig(row);
  return check.ok ? { ok: true, row } : { ok: false, issues: check.issues };
}

/** Levende sjabloondagen waarin de oefening staat (voor de waarschuwing in de editor). */
export function daysUsing(exerciseId: string, days: readonly TemplateDayRow[]): TemplateDayRow[] {
  return live(days).filter((d) => d.exerciseIds.includes(exerciseId));
}

// ── Fase 4b: dagen en volgorde beheren ───────────────────────────────────────

export function renameDay(
  day: TemplateDayRow,
  name: string,
  now: string,
): { ok: true; row: TemplateDayRow } | { ok: false; message: string } {
  const n = name.trim();
  if (!n) return { ok: false, message: 'Geef de dag een naam.' };
  if (n.length > 100) return { ok: false, message: 'Naam is te lang (max. 100 tekens).' };
  return { ok: true, row: { ...day, name: n, updatedAt: now } };
}

/** Dag verwijderen = tombstone. Gelogde trainingen van die dag blijven bestaan. */
export function deleteDay(day: TemplateDayRow, now: string): TemplateDayRow {
  return { ...day, updatedAt: now, deletedAt: now };
}

/**
 * Dag één plaats omhoog (-1) of omlaag (+1) binnen haar sjabloon. Nummert alle levende
 * dagen opnieuw 0, 1, 2, … (herstelt ook gaten of dubbele posities); geeft alleen de dagen
 * terug waarvan de positie echt verandert.
 */
export function moveDay(
  days: readonly TemplateDayRow[],
  dayId: string,
  dir: -1 | 1,
  now: string,
): TemplateDayRow[] {
  const day = days.find((d) => d.id === dayId);
  if (!day) return [];
  const list = live(days)
    .filter((d) => d.templateId === day.templateId)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const i = list.findIndex((d) => d.id === dayId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return [];
  [list[i], list[j]] = [list[j] as TemplateDayRow, list[i] as TemplateDayRow];
  return list.flatMap((d, position) =>
    d.position === position ? [] : [{ ...d, position, updatedAt: now }],
  );
}

/** Oefening één plaats omhoog/omlaag op een dag; null als dat niet kan. */
export function moveExercise(
  day: TemplateDayRow,
  exerciseId: string,
  dir: -1 | 1,
  now: string,
): TemplateDayRow | null {
  const ids = [...day.exerciseIds];
  const i = ids.indexOf(exerciseId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
  return { ...day, exerciseIds: ids, updatedAt: now };
}
