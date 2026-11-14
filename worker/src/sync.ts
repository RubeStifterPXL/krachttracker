import {
  ENTITY_NAMES,
  MAX_CLOCK_SKEW_MS,
  parseRow,
  type EntityName,
  type EntityRows,
  type ValidationIssue,
} from '@fit/core';
import { appliedIdsSql, fromDb, pullSql, TABLES, toDb, upsertSql } from './db/tables';

/** Maximaal aantal rijen per push (alle tabellen samen). */
export const MAX_PUSH_ROWS = 2000;

export interface SyncRequest {
  /** Cursor van de vorige pull; 0 = alles. */
  readonly since: number;
  /** Te pushen rijen per entiteit, in willekeurige volgorde. */
  readonly changes: Partial<Record<EntityName, unknown[]>>;
}

/**
 * Waarom een rij geweigerd werd:
 *  - 'clock'      → updated_at/deleted_at ligt te ver in de toekomst. De client corrigeert de
 *                   tijd en synct de rij opnieuw.
 *  - 'validation' → de inhoud is ongeldig en wordt nooit aanvaard. De client toont de rij
 *                   in een zichtbare foutenlijst; ze verdwijnt nooit stil.
 */
export type RejectReason = 'validation' | 'clock';

export interface RejectedRow {
  readonly entity: EntityName;
  readonly index: number;
  readonly id: string | null;
  readonly reason: RejectReason;
  readonly issues: readonly ValidationIssue[];
}

export interface SyncResponse {
  /** Nieuwe cursor voor de volgende sync. */
  readonly cursor: number;
  /** true als de opgegeven cursor niet (meer) bestaat; `changes` bevat dan alles. */
  readonly fullResync: boolean;
  /** Per entiteit: welke ids de server overnam en welke genegeerd (oudere of gelijke versie). */
  readonly results: Partial<Record<EntityName, { applied: string[]; ignored: string[] }>>;
  /** Ongeldige rijen: worden nooit aanvaard, de client mag ze uit de wachtrij halen. */
  readonly rejected: readonly RejectedRow[];
  /** Alle rijen (incl. tombstones) gewijzigd sinds `since`. */
  readonly changes: { [E in EntityName]: EntityRows[E][] };
}

export class SyncInputError extends Error {}

/** Valideert de envelop; gooit SyncInputError bij een onbruikbaar verzoek. */
export function parseSyncRequest(body: unknown): SyncRequest {
  if (typeof body !== 'object' || body === null)
    throw new SyncInputError('Body moet een object zijn.');
  const { since = 0, changes = {} } = body as { since?: unknown; changes?: unknown };
  if (typeof since !== 'number' || !Number.isInteger(since) || since < 0) {
    throw new SyncInputError('`since` moet een geheel getal ≥ 0 zijn.');
  }
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) {
    throw new SyncInputError('`changes` moet een object zijn.');
  }
  let total = 0;
  for (const [key, rows] of Object.entries(changes)) {
    if (!(ENTITY_NAMES as string[]).includes(key)) {
      throw new SyncInputError(`Onbekende entiteit: ${key}`);
    }
    if (!Array.isArray(rows)) throw new SyncInputError(`changes.${key} moet een lijst zijn.`);
    total += rows.length;
  }
  if (total > MAX_PUSH_ROWS) {
    throw new SyncInputError(`Maximaal ${MAX_PUSH_ROWS} rijen per sync; splits de push op.`);
  }
  return { since, changes: changes as SyncRequest['changes'] };
}

function futureIssues(row: { updatedAt: string; deletedAt: string | null }, nowMs: number) {
  const limit = nowMs + MAX_CLOCK_SKEW_MS;
  const issues: ValidationIssue[] = [];
  for (const key of ['updatedAt', 'deletedAt'] as const) {
    const v = row[key];
    if (v !== null && Date.parse(v) > limit) {
      issues.push({
        path: key,
        code: 'timestamp_in_future',
        message:
          'Tijdstip ligt meer dan 10 minuten in de toekomst; controleer de klok van dit toestel.',
      });
    }
  }
  return issues;
}

/**
 * Eén sync-ronde: push (LWW-upsert per UUID) en pull (alles na `since`), in één
 * atomaire D1-batch. Push en pull zien dus dezelfde, consistente toestand.
 *
 * Dit is het ENIGE schrijfpad naar de data; ook de MCP-tools gebruiken het later.
 */
export async function runSync(
  db: D1Database,
  req: SyncRequest,
  nowMs: number,
): Promise<SyncResponse> {
  const rejected: RejectedRow[] = [];
  const valid = new Map<EntityName, { ids: string[]; json: string }>();

  for (const entity of ENTITY_NAMES) {
    const input = req.changes[entity];
    if (!input || input.length === 0) continue;
    const spec = TABLES[entity];
    const dbRows: Record<string, unknown>[] = [];
    const ids: string[] = [];

    input.forEach((raw, index) => {
      const parsed = parseRow(entity, raw);
      if (!parsed.ok) {
        rejected.push({
          entity,
          index,
          id: parsed.id,
          reason: 'validation',
          issues: parsed.issues,
        });
        return;
      }
      const skew = futureIssues(parsed.row, nowMs);
      if (skew.length > 0) {
        rejected.push({ entity, index, id: parsed.row.id, reason: 'clock', issues: skew });
        return;
      }
      dbRows.push(toDb(spec, parsed.row));
      ids.push(parsed.row.id);
    });

    if (dbRows.length > 0) valid.set(entity, { ids, json: JSON.stringify(dbRows) });
  }

  const pushed = [...valid.entries()];
  const statements: D1PreparedStatement[] = [];

  if (pushed.length > 0) {
    statements.push(db.prepare('UPDATE sync_state SET seq = seq + 1 WHERE id = 1'));
    for (const [entity, { json }] of pushed) {
      statements.push(db.prepare(upsertSql(TABLES[entity])).bind(json));
    }
    for (const [entity, { json }] of pushed) {
      statements.push(db.prepare(appliedIdsSql(TABLES[entity])).bind(json));
    }
  }

  const seqIndex = statements.length;
  statements.push(db.prepare('SELECT seq FROM sync_state WHERE id = 1'));

  // Eerst de pull-queries met de opgegeven cursor; als die cursor niet bestaat
  // (bv. na een restore), herhalen we de pull hieronder vanaf 0.
  const pullIndex = statements.length;
  for (const entity of ENTITY_NAMES) {
    statements.push(db.prepare(pullSql(TABLES[entity])).bind(req.since));
  }

  const out = await db.batch<Record<string, unknown>>(statements);

  const results: SyncResponse['results'] = {};
  pushed.forEach(([entity, { ids }], i) => {
    const appliedRows = out[1 + pushed.length + i]?.results ?? [];
    const applied = new Set(appliedRows.map((r) => String(r.id)));
    results[entity] = {
      applied: [...new Set(ids.filter((id) => applied.has(id)))],
      ignored: [...new Set(ids.filter((id) => !applied.has(id)))],
    };
  });

  const cursor = Number(out[seqIndex]?.results[0]?.seq ?? 0);
  const fullResync = req.since > cursor;

  let pullResults = out.slice(pullIndex).map((r) => r.results);
  if (fullResync) {
    const again = await db.batch<Record<string, unknown>>(
      ENTITY_NAMES.map((entity) => db.prepare(pullSql(TABLES[entity])).bind(0)),
    );
    pullResults = again.map((r) => r.results);
  }

  const changes = Object.fromEntries(
    ENTITY_NAMES.map((entity, i) => [
      entity,
      (pullResults[i] ?? []).map((r) => fromDb(TABLES[entity], r)),
    ]),
  ) as SyncResponse['changes'];

  return { cursor, fullResync, results, rejected, changes };
}
