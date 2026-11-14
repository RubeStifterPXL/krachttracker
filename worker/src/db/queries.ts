import type { EntityName, EntityRows, LoggedSet, SetRow } from '@fit/core';
import { fromDb, TABLES } from './tables';

function columns(entity: EntityName, alias = ''): string {
  const prefix = alias ? `${alias}.` : '';
  return TABLES[entity].columns.map((c) => `${prefix}${c.col}`).join(', ');
}

/** Alle levende (niet-verwijderde) rijen van een entiteit, optioneel met extra filter. */
export async function listLive<E extends EntityName>(
  db: D1Database,
  entity: E,
  extraWhere = '',
  binds: unknown[] = [],
): Promise<EntityRows[E][]> {
  const spec = TABLES[entity];
  const { results } = await db
    .prepare(`SELECT ${columns(entity)} FROM ${spec.table} WHERE deleted_at IS NULL ${extraWhere}`)
    .bind(...binds)
    .all<Record<string, unknown>>();
  return results.map((r) => fromDb<E>(spec, r));
}

export async function getLive<E extends EntityName>(
  db: D1Database,
  entity: E,
  id: string,
): Promise<EntityRows[E] | null> {
  const [row] = await listLive(db, entity, 'AND id = ?1', [id]);
  return row ?? null;
}

export interface SetFilter {
  readonly exerciseIds?: readonly string[];
  /** Sessies gestart op of na dit tijdstip (ISO UTC). */
  readonly startedFrom?: string;
  /** Sessies gestart vóór dit tijdstip (ISO UTC). */
  readonly startedBefore?: string;
}

/**
 * Gelogde sets in het formaat van /core (met de starttijd van hun sessie).
 * Sets van een verwijderde sessie, of waarvan de sessie nog niet gesynct is, vallen weg.
 */
export async function loadLoggedSets(db: D1Database, filter: SetFilter = {}): Promise<LoggedSet[]> {
  const where = ['s.deleted_at IS NULL', 'se.deleted_at IS NULL'];
  const binds: unknown[] = [];
  if (filter.exerciseIds) {
    binds.push(JSON.stringify(filter.exerciseIds));
    where.push(`s.exercise_id IN (SELECT value FROM json_each(?${binds.length}))`);
  }
  if (filter.startedFrom) {
    binds.push(filter.startedFrom);
    where.push(`se.started_at >= ?${binds.length}`);
  }
  if (filter.startedBefore) {
    binds.push(filter.startedBefore);
    where.push(`se.started_at < ?${binds.length}`);
  }

  const { results } = await db
    .prepare(
      `SELECT ${columns('sets', 's')}, se.started_at AS session_started_at
       FROM sets s JOIN sessions se ON se.id = s.session_id
       WHERE ${where.join(' AND ')}`,
    )
    .bind(...binds)
    .all<Record<string, unknown>>();

  return results.map((r) => {
    const row = fromDb<'sets'>(TABLES.sets, r) as SetRow;
    return { ...row, sessionStartedAt: String(r.session_started_at) };
  });
}
