import type { EntityName, EntityRows } from '@fit/core';

type Kind = 'text' | 'num' | 'bool' | 'json';

interface Column {
  /** Veldnaam in het wire-formaat (camelCase). */
  readonly key: string;
  /** Kolomnaam in D1 (snake_case). */
  readonly col: string;
  readonly kind: Kind;
}

export interface TableSpec {
  readonly entity: EntityName;
  readonly table: string;
  readonly columns: readonly Column[];
}

const c = (key: string, col: string, kind: Kind): Column => ({ key, col, kind });

/** Kolommen die elke gesyncte tabel heeft (server_seq wordt apart beheerd). */
const VERSIONED: readonly Column[] = [
  c('id', 'id', 'text'),
  c('updatedAt', 'updated_at', 'text'),
  c('deletedAt', 'deleted_at', 'text'),
];

function spec(entity: EntityName, table: string, columns: Column[]): TableSpec {
  return { entity, table, columns: [...VERSIONED, ...columns] };
}

export const TABLES: { readonly [E in EntityName]: TableSpec } = {
  exercises: spec('exercises', 'exercises', [
    c('name', 'name', 'text'),
    c('incrementKg', 'increment_kg', 'num'),
    c('setCount', 'set_count', 'num'),
    c('defaultRange', 'default_range', 'json'),
    c('sameRangeForAllSets', 'same_range_for_all_sets', 'bool'),
    c('setRanges', 'set_ranges', 'json'),
    c('startWeightKg', 'start_weight_kg', 'num'),
    c('primaryMuscles', 'primary_muscles', 'json'),
    c('secondaryMuscles', 'secondary_muscles', 'json'),
  ]),
  templates: spec('templates', 'templates', [c('name', 'name', 'text')]),
  templateDays: spec('templateDays', 'template_days', [
    c('templateId', 'template_id', 'text'),
    c('name', 'name', 'text'),
    c('position', 'position', 'num'),
    c('exerciseIds', 'exercise_ids', 'json'),
  ]),
  sessions: spec('sessions', 'sessions', [
    c('startedAt', 'started_at', 'text'),
    c('templateDayId', 'template_day_id', 'text'),
    c('note', 'note', 'text'),
  ]),
  sets: spec('sets', 'sets', [
    c('sessionId', 'session_id', 'text'),
    c('exerciseId', 'exercise_id', 'text'),
    c('setNumber', 'set_number', 'num'),
    c('isWarmup', 'is_warmup', 'bool'),
    c('weightKg', 'weight_kg', 'num'),
    c('reps', 'reps', 'num'),
    c('rir', 'rir', 'num'),
    c('note', 'note', 'text'),
    c('range', 'range', 'json'),
  ]),
  bodyweight: spec('bodyweight', 'bodyweight', [c('date', 'date', 'text'), c('kg', 'kg', 'num')]),
  phases: spec('phases', 'phases', [
    c('type', 'type', 'text'),
    c('startDate', 'start_date', 'text'),
    c('targetKg', 'target_kg', 'num'),
  ]),
  measurements: spec('measurements', 'measurements', [
    c('date', 'date', 'text'),
    c('site', 'site', 'text'),
    c('cm', 'cm', 'num'),
  ]),
  formulas: spec('formulas', 'formulas', [
    c('name', 'name', 'text'),
    c('ingredients', 'ingredients', 'json'),
  ]),
};

type DbValue = string | number | null;

/** Wire-rij → D1-rij (snake_case, booleans als 0/1, geneste waarden als JSON-tekst). */
export function toDb(spec: TableSpec, row: object): Record<string, DbValue> {
  const src = row as Record<string, unknown>;
  const out: Record<string, DbValue> = {};
  for (const { key, col, kind } of spec.columns) {
    const v = src[key];
    if (v === null || v === undefined) out[col] = null;
    else if (kind === 'bool') out[col] = v ? 1 : 0;
    else if (kind === 'json') out[col] = JSON.stringify(v);
    else out[col] = v as string | number;
  }
  return out;
}

/** D1-rij → wire-rij. */
export function fromDb<E extends EntityName>(
  spec: TableSpec,
  dbRow: Record<string, unknown>,
): EntityRows[E] {
  const out: Record<string, unknown> = {};
  for (const { key, col, kind } of spec.columns) {
    const v = dbRow[col];
    if (v === null || v === undefined) out[key] = null;
    else if (kind === 'bool') out[key] = v === 1 || v === true;
    else if (kind === 'json') out[key] = JSON.parse(String(v));
    else out[key] = v;
  }
  return out as EntityRows[E];
}

const SEQ = '(SELECT seq FROM sync_state WHERE id = 1)';

/**
 * Upsert van een hele lijst rijen (als JSON in ?1) in ÉÉN statement, met last-write-wins:
 *  - nieuwere updated_at wint; een oudere write overschrijft nooit (ook geen tombstone);
 *  - bij gelijke updated_at wint een tombstone van een levende rij;
 *  - anders blijft de bestaande rij staan (herhaalde write = no-op).
 * Zelfde regel als `incomingWins` in @fit/core. Gewijzigde rijen krijgen de huidige seq.
 */
export function upsertSql(spec: TableSpec): string {
  const t = spec.table;
  const cols = spec.columns.map((x) => x.col);
  return `INSERT INTO ${t} (${cols.join(', ')}, server_seq)
SELECT ${cols.map((col) => `j.value ->> '${col}'`).join(', ')}, ${SEQ}
FROM json_each(?1) AS j WHERE true
ON CONFLICT (id) DO UPDATE SET
  ${cols
    .filter((col) => col !== 'id')
    .map((col) => `${col} = excluded.${col}`)
    .join(',\n  ')},
  server_seq = excluded.server_seq
WHERE excluded.updated_at > ${t}.updated_at
   OR (excluded.updated_at = ${t}.updated_at
       AND excluded.deleted_at IS NOT NULL AND ${t}.deleted_at IS NULL)`;
}

/** Welke ids uit ?1 zijn in deze push echt gewijzigd (server_seq = huidige seq)? */
export function appliedIdsSql(spec: TableSpec): string {
  return `SELECT id FROM ${spec.table}
WHERE server_seq = ${SEQ}
  AND id IN (SELECT j.value ->> 'id' FROM json_each(?1) AS j)`;
}

export function pullSql(spec: TableSpec): string {
  return `SELECT ${spec.columns.map((x) => x.col).join(', ')}, server_seq
FROM ${spec.table} WHERE server_seq > ?1 ORDER BY server_seq, id`;
}
