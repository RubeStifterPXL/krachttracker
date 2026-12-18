import {
  buildExport,
  ENTITY_NAMES,
  exportToCsvZip,
  exportToJson,
  parseImportFile,
  planImport,
  type ImportProblem,
  type OutboxEntry,
  type OutboxRow,
} from '@fit/core';
import { allLocalEntries, type LocalDb } from './store';

/**
 * Export en import van alle data op dit toestel (fase 5), zonder DOM (testbaar).
 * Export leest IndexedDB (werkt dus ook offline). Import gaat per rij door parseRow en
 * last-write-wins, en schrijft via saveRows: rij + outbox, daarna synct het vanzelf.
 */
export interface ExportResult {
  readonly fileName: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
  readonly rows: number;
}

export async function exportData(
  db: LocalDb,
  format: 'json' | 'csv',
  nowIso: string,
): Promise<ExportResult> {
  const file = buildExport(await allLocalEntries(db), nowIso);
  const rows = ENTITY_NAMES.reduce((n, e) => n + file.data[e].length, 0);
  const day = nowIso.slice(0, 10);
  return format === 'json'
    ? {
        fileName: `krachttracker-${day}.json`,
        mime: 'application/json',
        bytes: new TextEncoder().encode(exportToJson(file)),
        rows,
      }
    : {
        fileName: `krachttracker-${day}-csv.zip`,
        mime: 'application/zip',
        bytes: exportToCsvZip(file),
        rows,
      };
}

export interface ImportResult {
  /** Nieuw of nieuwer dan op dit toestel: opgeslagen (en gaat mee met de volgende sync). */
  readonly written: number;
  /** Stond er al (zelfde of nieuwere versie): niets veranderd. */
  readonly unchanged: number;
  /** Ongeldige rijen of bestandsfouten: NIET geïmporteerd, wel getoond. */
  readonly problems: readonly ImportProblem[];
}

export async function importFile(
  db: LocalDb,
  save: (entries: readonly OutboxEntry[]) => Promise<void>,
  name: string,
  bytes: Uint8Array,
): Promise<ImportResult> {
  const parsed = parseImportFile(name, bytes);
  const local = new Map<string, OutboxRow>(
    (await allLocalEntries(db)).map((e) => [`${e.entity}:${e.row.id}`, e.row]),
  );
  const plan = planImport(parsed.entries, (entity, id) => local.get(`${entity}:${id}`));
  if (plan.toWrite.length > 0) await save(plan.toWrite);
  return { written: plan.toWrite.length, unchanged: plan.unchanged, problems: parsed.problems };
}
