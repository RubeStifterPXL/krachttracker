/**
 * Wire-formaat van alle gesyncte rijen (camelCase), gedeeld door client en server.
 * Elke rij: `id` (client-UUID), `updatedAt`, `deletedAt` (tombstone).
 */
import { z } from 'zod';
import { isValidLocalDate } from './dates';
import { isCanonicalTimestamp } from './sync';
import { rangeIssues, setIssues, validateExerciseConfig } from './validation';
import type { ValidationIssue } from './types';

const id = z.string().min(1).max(64);
const timestamp = z.string().refine(isCanonicalTimestamp, {
  message: "Verwacht ISO-8601 UTC met milliseconden, bv. '2026-11-14T12:00:00.000Z'.",
});
const localDate = z.string().refine(isValidLocalDate, { message: "Verwacht 'YYYY-MM-DD'." });
const text = (max: number) => z.string().max(max);
const num = z.number().finite();
const repRange = z.object({ min: z.number().int(), max: z.number().int() });

const versioned = {
  id,
  updatedAt: timestamp,
  deletedAt: timestamp.nullable(),
};

export const exerciseRow = z.object({
  ...versioned,
  name: text(100).min(1),
  incrementKg: num,
  setCount: z.number().int(),
  defaultRange: repRange,
  sameRangeForAllSets: z.boolean(),
  /** Sleutel = setnummer als tekst (JSON-objectsleutels zijn altijd tekst). */
  setRanges: z.record(z.string().regex(/^\d+$/), repRange),
  startWeightKg: num.nullable(),
  primaryMuscles: z.array(text(40).min(1)).max(10),
  secondaryMuscles: z.array(text(40).min(1)).max(10),
});

export const templateRow = z.object({ ...versioned, name: text(100).min(1) });

export const templateDayRow = z.object({
  ...versioned,
  templateId: id,
  name: text(100).min(1),
  position: z.number().int().min(0),
  /** Volgorde van de oefeningen op deze dag. */
  exerciseIds: z.array(id).max(50),
});

export const sessionRow = z.object({
  ...versioned,
  startedAt: timestamp,
  templateDayId: id.nullable(),
  note: text(2000).nullable(),
});

export const setRow = z.object({
  ...versioned,
  sessionId: id,
  exerciseId: id,
  setNumber: z.number().int(),
  isWarmup: z.boolean(),
  weightKg: num,
  reps: z.number().int(),
  rir: z.number().int().nullable(),
  note: text(500).nullable(),
  /** Snapshot van de rep-range die gold bij de start van de sessie. */
  range: repRange,
});

export const bodyweightRow = z.object({ ...versioned, date: localDate, kg: num.positive() });

export const phaseRow = z.object({
  ...versioned,
  type: z.enum(['bulk', 'cut']),
  startDate: localDate,
  targetKg: num.positive().nullable(),
});

export const measurementRow = z.object({
  ...versioned,
  date: localDate,
  /** Vrij uitbreidbaar: 'taille', 'borst', 'arm links', … */
  site: text(40).min(1),
  cm: num.positive(),
});

export const formulaRow = z.object({
  ...versioned,
  name: text(100).min(1),
  ingredients: z
    .array(z.object({ name: text(100).min(1), gramsPerServing: num.positive() }))
    .min(1)
    .max(30),
});

export type ExerciseRow = z.infer<typeof exerciseRow>;
export type TemplateRow = z.infer<typeof templateRow>;
export type TemplateDayRow = z.infer<typeof templateDayRow>;
export type SessionRow = z.infer<typeof sessionRow>;
export type SetRow = z.infer<typeof setRow>;
export type BodyweightRow = z.infer<typeof bodyweightRow>;
export type PhaseRow = z.infer<typeof phaseRow>;
export type MeasurementRow = z.infer<typeof measurementRow>;
export type FormulaRow = z.infer<typeof formulaRow>;

/** Domeinregels bovenop de vorm (zod). Tombstones worden niet inhoudelijk gecontroleerd. */
const semanticChecks: Partial<Record<EntityName, (row: never) => ValidationIssue[]>> = {
  exercises: (row: ExerciseRow) => {
    const r = validateExerciseConfig({ ...row, setRanges: row.setRanges });
    return r.ok ? [] : [...r.issues];
  },
  sets: (row: SetRow) => [...setIssues(row, 'set'), ...rangeIssues(row.range, 'range')],
};

export const ENTITY_SCHEMAS = {
  exercises: exerciseRow,
  templates: templateRow,
  templateDays: templateDayRow,
  sessions: sessionRow,
  sets: setRow,
  bodyweight: bodyweightRow,
  phases: phaseRow,
  measurements: measurementRow,
  formulas: formulaRow,
} as const;

export type EntityName = keyof typeof ENTITY_SCHEMAS;
export const ENTITY_NAMES = Object.keys(ENTITY_SCHEMAS) as EntityName[];

export interface EntityRows {
  exercises: ExerciseRow;
  templates: TemplateRow;
  templateDays: TemplateDayRow;
  sessions: SessionRow;
  sets: SetRow;
  bodyweight: BodyweightRow;
  phases: PhaseRow;
  measurements: MeasurementRow;
  formulas: FormulaRow;
}

export type RowParseResult<E extends EntityName> =
  | { readonly ok: true; readonly row: EntityRows[E] }
  | { readonly ok: false; readonly id: string | null; readonly issues: ValidationIssue[] };

/** Valideert één inkomende rij: eerst de vorm, dan (voor levende rijen) de domeinregels. */
export function parseRow<E extends EntityName>(entity: E, input: unknown): RowParseResult<E> {
  const parsed = ENTITY_SCHEMAS[entity].safeParse(input);
  const rawId =
    typeof input === 'object' &&
    input !== null &&
    typeof (input as { id?: unknown }).id === 'string'
      ? (input as { id: string }).id
      : null;

  if (!parsed.success) {
    return {
      ok: false,
      id: rawId,
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        code: 'invalid_shape',
        message: i.message,
      })),
    };
  }

  const row = parsed.data as EntityRows[E];
  const check = semanticChecks[entity] as ((r: EntityRows[E]) => ValidationIssue[]) | undefined;
  const issues = row.deletedAt === null && check ? check(row) : [];
  return issues.length === 0 ? { ok: true, row } : { ok: false, id: row.id, issues };
}
