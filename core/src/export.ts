/**
 * Export en import van ALLE data (fase 5), los van de server: werkt op de rijen in het
 * wire-formaat (zoals in IndexedDB en /api/sync), inclusief tombstones. Daardoor geeft
 * export → import exact dezelfde database (round-trip), en is importeren veilig: elke rij
 * gaat door dezelfde controle (parseRow) en last-write-wins (incomingWins) als een sync.
 *
 * - JSON: één bestand met alles.
 * - CSV: één bestand per tabel (in een ZIP), voor Excel met Belgische instellingen:
 *   scheidingsteken ";" en decimale komma. Lijsten/objecten (rep-range, spiergroepen,
 *   ingrediënten) staan als JSON in de cel. Leeg = null.
 */
import { ENTITY_NAMES, ENTITY_SCHEMAS, parseRow, type EntityName } from './rows';
import { incomingWins } from './sync';
import type { OutboxEntry, OutboxRow } from './sync-client';
import type { ValidationIssue } from './types';
import { unzipStore, utf8Decode, utf8Encode, zipStore, ZipError } from './zip';

export const EXPORT_FORMAT = 'krachttracker-export';
export const EXPORT_VERSION = 1;

export type ExportData = { [E in EntityName]: OutboxRow[] };

export interface ExportFile {
  readonly format: typeof EXPORT_FORMAT;
  readonly version: typeof EXPORT_VERSION;
  readonly exportedAt: string;
  readonly data: ExportData;
}

type Kind = 'text' | 'num' | 'bool' | 'json';

/** CSV-kolommen per tabel, in vaste volgorde (een test bewaakt dat ze de schema's volgen). */
export const CSV_COLUMNS: { readonly [E in EntityName]: readonly (readonly [string, Kind])[] } = {
  exercises: [
    ['id', 'text'],
    ['name', 'text'],
    ['incrementKg', 'num'],
    ['setCount', 'num'],
    ['defaultRange', 'json'],
    ['sameRangeForAllSets', 'bool'],
    ['setRanges', 'json'],
    ['startWeightKg', 'num'],
    ['primaryMuscles', 'json'],
    ['secondaryMuscles', 'json'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
  templates: [
    ['id', 'text'],
    ['name', 'text'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
  templateDays: [
    ['id', 'text'],
    ['templateId', 'text'],
    ['name', 'text'],
    ['position', 'num'],
    ['exerciseIds', 'json'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
  sessions: [
    ['id', 'text'],
    ['startedAt', 'text'],
    ['templateDayId', 'text'],
    ['note', 'text'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
  sets: [
    ['id', 'text'],
    ['sessionId', 'text'],
    ['exerciseId', 'text'],
    ['setNumber', 'num'],
    ['isWarmup', 'bool'],
    ['weightKg', 'num'],
    ['reps', 'num'],
    ['rir', 'num'],
    ['note', 'text'],
    ['range', 'json'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
  bodyweight: [
    ['id', 'text'],
    ['date', 'text'],
    ['kg', 'num'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
  phases: [
    ['id', 'text'],
    ['type', 'text'],
    ['startDate', 'text'],
    ['targetKg', 'num'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
  measurements: [
    ['id', 'text'],
    ['date', 'text'],
    ['site', 'text'],
    ['cm', 'num'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
  formulas: [
    ['id', 'text'],
    ['name', 'text'],
    ['ingredients', 'json'],
    ['updatedAt', 'text'],
    ['deletedAt', 'text'],
  ],
};

/** Schema-sleutels per tabel (voor de test die CSV_COLUMNS bewaakt). */
export function schemaKeys(entity: EntityName): string[] {
  return Object.keys(ENTITY_SCHEMAS[entity].shape);
}

/** Bestandsnaam per tabel in de CSV-export, bv. "sets.csv", "template-days.csv". */
export const csvFileName = (entity: EntityName) =>
  `${entity.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}.csv`;

export function buildExport(entries: readonly OutboxEntry[], exportedAt: string): ExportFile {
  const data = Object.fromEntries(ENTITY_NAMES.map((e) => [e, [] as OutboxRow[]])) as ExportData;
  for (const { entity, row } of entries) data[entity].push(row);
  for (const e of ENTITY_NAMES) data[e].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt, data };
}

export const exportToJson = (file: ExportFile): string => JSON.stringify(file, null, 2);

// ── CSV ───────────────────────────────────────────────────────────────────────

const SEP = ';';
const BOM = '\uFEFF';

function cell(value: unknown, kind: Kind): string {
  if (value === null || value === undefined) return '';
  let s: string;
  if (kind === 'num') s = String(value).replace('.', ',');
  else if (kind === 'bool') s = value ? 'true' : 'false';
  else if (kind === 'json') s = JSON.stringify(value);
  else s = String(value);
  return /[";\r\n]/.test(s) || s !== s.trim() ? `"${s.replaceAll('"', '""')}"` : s;
}

export function tableToCsv(entity: EntityName, rows: readonly OutboxRow[]): string {
  const cols = CSV_COLUMNS[entity];
  const lines = [cols.map(([k]) => k).join(SEP)];
  for (const row of rows) lines.push(cols.map(([k, kind]) => cell(row[k], kind)).join(SEP));
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** RFC 4180-achtig: aanhalingstekens, "" binnen een cel, regeleinden in een cel. */
function parseCsvRecords(text: string): string[][] {
  const s = text.startsWith(BOM) ? text.slice(1) : text;
  const sep = s.slice(0, s.search(/\r?\n|$/)).includes(SEP) ? SEP : ',';
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      record.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records.filter((r) => !(r.length === 1 && r[0] === ''));
}

function fromCell(raw: string, kind: Kind): unknown {
  if (raw === '') return null;
  if (kind === 'num') {
    const n = Number(raw.trim().replace(',', '.'));
    return Number.isFinite(n) ? n : raw;
  }
  if (kind === 'bool') {
    const v = raw.trim().toLowerCase();
    return v === 'true' || v === 'waar' || v === '1'
      ? true
      : v === 'false' || v === 'onwaar' || v === '0'
        ? false
        : raw;
  }
  if (kind === 'json') {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** CSV van één tabel → ruwe rijen (nog niet gecontroleerd; dat doet parseImport). */
export function csvToRows(entity: EntityName, text: string): Record<string, unknown>[] {
  const [header, ...records] = parseCsvRecords(text);
  if (!header) return [];
  const kinds = new Map(CSV_COLUMNS[entity]);
  return records.map((rec) => {
    const row: Record<string, unknown> = {};
    header.forEach((col, i) => {
      const kind = kinds.get(col.trim());
      if (kind) row[col.trim()] = fromCell(rec[i] ?? '', kind);
    });
    return row;
  });
}

export function exportToCsvZip(file: ExportFile): Uint8Array {
  return zipStore(
    ENTITY_NAMES.map((e) => ({
      name: csvFileName(e),
      data: utf8Encode(tableToCsv(e, file.data[e])),
    })),
    new Date(file.exportedAt),
  );
}

// ── Import ────────────────────────────────────────────────────────────────────

export interface ImportProblem {
  readonly entity: EntityName | null;
  readonly id: string | null;
  readonly issues: readonly ValidationIssue[];
}

export interface ParsedImport {
  readonly entries: OutboxEntry[];
  readonly problems: ImportProblem[];
}

function problem(message: string): ImportProblem {
  return { entity: null, id: null, issues: [{ path: '', code: 'invalid_file', message }] };
}

function checkRows(raw: Partial<Record<EntityName, unknown[]>>): ParsedImport {
  const entries: OutboxEntry[] = [];
  const problems: ImportProblem[] = [];
  for (const entity of ENTITY_NAMES) {
    for (const input of raw[entity] ?? []) {
      const r = parseRow(entity, input);
      if (r.ok) entries.push({ entity, row: r.row as unknown as OutboxRow });
      else problems.push({ entity, id: r.id, issues: r.issues });
    }
  }
  return { entries, problems };
}

/** JSON-export → gecontroleerde rijen. Een ongeldige rij wordt gemeld, de rest gaat door. */
export function parseExportJson(text: string): ParsedImport {
  let file: unknown;
  try {
    file = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text);
  } catch {
    return { entries: [], problems: [problem('Geen geldige JSON.')] };
  }
  const f = file as Partial<ExportFile> | null;
  if (!f || f.format !== EXPORT_FORMAT) {
    return { entries: [], problems: [problem('Dit is geen export van de krachttracker.')] };
  }
  if (f.version !== EXPORT_VERSION) {
    return { entries: [], problems: [problem(`Onbekende exportversie ${String(f.version)}.`)] };
  }
  if (typeof f.data !== 'object' || f.data === null) {
    return { entries: [], problems: [problem('Export zonder data.')] };
  }
  const unknown = Object.keys(f.data).filter((k) => !(ENTITY_NAMES as string[]).includes(k));
  const result = checkRows(f.data as Partial<Record<EntityName, unknown[]>>);
  return {
    entries: result.entries,
    problems: [
      ...unknown.map((k) => problem(`Onbekende tabel "${k}" overgeslagen.`)),
      ...result.problems,
    ],
  };
}

const entityForCsv = (fileName: string): EntityName | null => {
  const base = fileName.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  return ENTITY_NAMES.find((e) => csvFileName(e) === base) ?? null;
};

/** Losse CSV-bestanden (naam = tabel, bv. "sets.csv") → gecontroleerde rijen. */
export function parseCsvFiles(files: readonly { name: string; text: string }[]): ParsedImport {
  const raw: Partial<Record<EntityName, unknown[]>> = {};
  const skipped: ImportProblem[] = [];
  for (const f of files) {
    const entity = entityForCsv(f.name);
    if (!entity) {
      skipped.push(problem(`"${f.name}" hoort bij geen tabel (verwacht bv. "sets.csv").`));
      continue;
    }
    raw[entity] = [...(raw[entity] ?? []), ...csvToRows(entity, f.text)];
  }
  const result = checkRows(raw);
  return { entries: result.entries, problems: [...skipped, ...result.problems] };
}

/** Een gekozen bestand (.json, .zip met CSV's, of .csv) → gecontroleerde rijen. */
export function parseImportFile(name: string, bytes: Uint8Array): ParsedImport {
  const lower = name.toLowerCase();
  if (lower.endsWith('.zip')) {
    try {
      const files = unzipStore(bytes).filter((f) => f.name.toLowerCase().endsWith('.csv'));
      return parseCsvFiles(files.map((f) => ({ name: f.name, text: utf8Decode(f.data) })));
    } catch (e) {
      return {
        entries: [],
        problems: [problem(e instanceof ZipError ? e.message : 'ZIP niet leesbaar.')],
      };
    }
  }
  if (lower.endsWith('.csv')) return parseCsvFiles([{ name, text: utf8Decode(bytes) }]);
  return parseExportJson(utf8Decode(bytes));
}

export interface ImportPlan {
  /** Te schrijven rijen (nieuwer dan lokaal, of lokaal onbekend). */
  readonly toWrite: OutboxEntry[];
  /** Al aanwezig met dezelfde of een nieuwere versie: niets te doen. */
  readonly unchanged: number;
}

/**
 * Wat een import echt verandert: per rij last-write-wins tegen de lokale versie, zoals een
 * sync. Een oudere export overschrijft dus nooit nieuwere data, en twee keer importeren
 * verandert de tweede keer niets. Dubbele id's in de import: de nieuwste wint.
 */
export function planImport(
  entries: readonly OutboxEntry[],
  existing: (entity: EntityName, id: string) => OutboxRow | undefined,
): ImportPlan {
  const best = new Map<string, OutboxEntry>();
  for (const e of entries) {
    const key = `${e.entity}:${e.row.id}`;
    const prev = best.get(key);
    if (!prev || incomingWins(e.row, prev.row)) best.set(key, e);
  }
  const toWrite: OutboxEntry[] = [];
  let unchanged = 0;
  for (const e of best.values()) {
    const local = existing(e.entity, e.row.id);
    if (!local || incomingWins(e.row, local)) toWrite.push(e);
    else unchanged++;
  }
  return { toWrite, unchanged };
}
