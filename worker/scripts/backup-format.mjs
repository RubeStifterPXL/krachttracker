// Back-upformaat (fase 7) en de restore-SQL. Puur, zonder I/O: gedeeld door de Worker
// (cron, src/backup.ts), het restore-script (backup-restore.mjs) en de tests.
//
// Een back-up is een EXACTE kopie van de gesyncte D1-tabellen: ruwe rijen (snake_case),
// inclusief tombstones en server_seq, plus de cursor (sync_state.seq) op dat moment.
// Restore zet die rijen met hun ORIGINELE server_seq terug in een lege database en zet de
// cursor op die van de back-up. Gevolg voor toestellen:
//   - cursor ≤ back-upcursor → pull geeft precies wat ze nog niet hadden;
//   - cursor > back-upcursor (gesynct ná de back-up) → fullResync: ze pushen alles opnieuw
//     (last-write-wins), zodat wat na de back-up gebeurde terugkomt.

export const BACKUP_FORMAT = 'krachttracker-backup';
export const BACKUP_VERSION = 1;
export const BACKUP_PREFIX = 'backup:';
export const BACKUP_KEEP = 8;
/** KV: max. 25 MiB per waarde. */
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;
/** D1: max. 100 000 bytes per SQL-statement; marge voor de rest van het statement. */
export const MAX_STATEMENT_BYTES = 90_000;

/** De gesyncte tabellen, in een vaste volgorde (= TABLES in src/db/tables.ts). */
export const BACKUP_TABLES = [
  'exercises',
  'templates',
  'template_days',
  'sessions',
  'sets',
  'bodyweight',
  'phases',
  'measurements',
  'formulas',
];

/**
 * Momentopname: eerst de cursor, dan elke tabel (vaste volgorde). Gedeeld door de cron
 * (één D1-batch) en `npm run backup:file` (wrangler).
 */
export const SNAPSHOT_SQL = [
  'SELECT seq FROM sync_state WHERE id = 1',
  ...BACKUP_TABLES.map((t) => `SELECT * FROM ${t} ORDER BY server_seq, id`),
];

/** Back-up uit de resultaten van SNAPSHOT_SQL (zelfde volgorde). */
export function backupFromSnapshot(createdAt, results) {
  if (results.length !== SNAPSHOT_SQL.length) {
    throw new Error(
      `Momentopname onvolledig: ${results.length}/${SNAPSHOT_SQL.length} resultaten.`,
    );
  }
  const [seqRows, ...tableRows] = results;
  return parseBackup({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt,
    cursor: Number(seqRows[0]?.seq ?? 0),
    tables: Object.fromEntries(BACKUP_TABLES.map((t, i) => [t, tableRows[i]])),
  });
}

const SAFE_COLUMN = /^[a-z][a-z0-9_]*$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** KV-sleutel per versie; ISO-tijden sorteren chronologisch. */
export function backupKey(createdAt) {
  if (!ISO.test(createdAt)) throw new Error(`Ongeldig tijdstip: ${createdAt}`);
  return `${BACKUP_PREFIX}${createdAt}`;
}

/** Back-upsleutels die weg mogen: alles behalve de nieuwste `keep`. Andere sleutels nooit. */
export function keysToPrune(keys, keep = BACKUP_KEEP) {
  const backups = keys.filter((k) => k.startsWith(BACKUP_PREFIX)).sort();
  return backups.slice(0, Math.max(0, backups.length - keep));
}

class BackupFormatError extends Error {}

function fail(message) {
  throw new BackupFormatError(`Ongeldige back-up: ${message}`);
}

/** Leest en controleert een back-up (tekst of object). Gooit bij elke afwijking. */
export function parseBackup(input) {
  let b = input;
  if (typeof input === 'string') {
    try {
      b = JSON.parse(input);
    } catch {
      fail('geen geldige JSON.');
    }
  }
  if (typeof b !== 'object' || b === null) fail('geen object.');
  if (b.format !== BACKUP_FORMAT) fail(`format moet "${BACKUP_FORMAT}" zijn.`);
  if (b.version !== BACKUP_VERSION) fail(`onbekende versie ${String(b.version)}.`);
  if (typeof b.createdAt !== 'string' || !ISO.test(b.createdAt)) fail('createdAt ontbreekt.');
  if (!Number.isInteger(b.cursor) || b.cursor < 0) fail('cursor moet een geheel getal ≥ 0 zijn.');
  if (typeof b.tables !== 'object' || b.tables === null || Array.isArray(b.tables)) {
    fail('tables moet een object zijn.');
  }
  for (const name of Object.keys(b.tables)) {
    if (!BACKUP_TABLES.includes(name)) fail(`onbekende tabel "${name}".`);
  }
  for (const name of BACKUP_TABLES) {
    const rows = b.tables[name];
    if (!Array.isArray(rows)) fail(`tabel "${name}" ontbreekt.`);
    rows.forEach((row, i) => {
      const at = `${name}[${i}]`;
      if (typeof row !== 'object' || row === null || Array.isArray(row)) fail(`${at} is geen rij.`);
      for (const [col, v] of Object.entries(row)) {
        if (!SAFE_COLUMN.test(col)) fail(`${at}: ongeldige kolomnaam "${col}".`);
        if (v !== null && typeof v !== 'string' && typeof v !== 'number') {
          fail(`${at}.${col}: alleen tekst, getal of null.`);
        }
      }
      if (typeof row.id !== 'string' || row.id === '') fail(`${at}: id ontbreekt.`);
      if (typeof row.updated_at !== 'string') fail(`${at}: updated_at ontbreekt.`);
      if (!Number.isInteger(row.server_seq) || row.server_seq < 0 || row.server_seq > b.cursor) {
        fail(`${at}: server_seq moet tussen 0 en de cursor (${b.cursor}) liggen.`);
      }
    });
  }
  return b;
}

/** Aantal rijen per tabel (voor de vergelijking vóór/na een restore). */
export function rowCounts(backup) {
  return Object.fromEntries(BACKUP_TABLES.map((t) => [t, backup.tables[t].length]));
}

/**
 * Mag deze back-up in deze database? Alleen in een LEGE database (enkel de seed uit de
 * migraties): geen rijen buiten `exercises` en een cursor die niet verder staat dan die van
 * de back-up. Anders zouden we nieuwere data of cursors van toestellen in de war sturen.
 * @param {{ seq: number, userRows: number }} target
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function restoreAllowed(target, backup) {
  if (target.userRows > 0) {
    return {
      ok: false,
      reason: `De doeldatabase bevat al ${target.userRows} rij(en) buiten de oefeningen; restore alleen in een lege database.`,
    };
  }
  if (target.seq > backup.cursor) {
    return {
      ok: false,
      reason: `De cursor van de doeldatabase (${target.seq}) staat verder dan die van de back-up (${backup.cursor}).`,
    };
  }
  return { ok: true };
}

/** SQL die het aantal rijen buiten `exercises` en de cursor geeft (voor restoreAllowed). */
export const TARGET_STATE_SQL = `SELECT (SELECT seq FROM sync_state WHERE id = 1) AS seq, (${BACKUP_TABLES.filter(
  (t) => t !== 'exercises',
)
  .map((t) => `(SELECT COUNT(*) FROM ${t})`)
  .join(' + ')}) AS userRows`;

const sqlString = (text) => `'${text.replaceAll("'", "''")}'`;
const utf8Bytes = (text) => new TextEncoder().encode(text).length;

function upsertStatement(table, columns, rows) {
  const cols = columns.join(', ');
  const values = columns.map((c) => `j.value ->> '${c}'`).join(', ');
  const updates = columns
    .filter((c) => c !== 'id')
    .map((c) => `${c} = excluded.${c}`)
    .join(', ');
  // Last-write-wins zoals upsertSql in src/db/tables.ts, met twee verschillen:
  //  - de server_seq komt uit de back-up (geen nieuwe);
  //  - bij gelijke updated_at wint de back-up. De doeldatabase is leeg, dus een gelijke rij
  //    is een seed-rij; zo wordt ze een exacte kopie, ook haar server_seq (anders kan een
  //    toestel een seed-wijziging missen). Een seed-rij die in de migraties NIEUWER is dan
  //    de back-up blijft staan.
  return `INSERT INTO ${table} (${cols}) SELECT ${values} FROM json_each(${sqlString(
    JSON.stringify(rows),
  )}) AS j WHERE true ON CONFLICT (id) DO UPDATE SET ${updates} WHERE excluded.updated_at >= ${table}.updated_at;`;
}

/**
 * De statements die een (gecontroleerde) back-up terugzetten, elk ≤ maxBytes. Rijen per
 * tabel in stukken; het laatste statement zet de cursor op die van de back-up.
 */
export function restoreStatements(backup, maxBytes = MAX_STATEMENT_BYTES) {
  const statements = [];
  for (const table of BACKUP_TABLES) {
    // Per kolommenset groeperen (alle rijen van één tabel hebben normaal dezelfde kolommen).
    const groups = new Map();
    for (const row of backup.tables[table]) {
      const columns = Object.keys(row).sort();
      const key = columns.join(',');
      if (!groups.has(key)) groups.set(key, { columns, rows: [] });
      groups.get(key).rows.push(row);
    }
    for (const { columns, rows } of groups.values()) {
      // Grootte = leeg statement + per rij haar (ge-escapete) JSON + een komma.
      const base = utf8Bytes(upsertStatement(table, columns, []));
      let chunk = [];
      let size = base;
      for (const row of rows) {
        const rowBytes = utf8Bytes(JSON.stringify(row).replaceAll("'", "''")) + 1;
        if (base + rowBytes > maxBytes) {
          throw new Error(`Rij ${table}/${row.id} is te groot voor één SQL-statement.`);
        }
        if (size + rowBytes > maxBytes) {
          statements.push(upsertStatement(table, columns, chunk));
          chunk = [];
          size = base;
        }
        chunk.push(row);
        size += rowBytes;
      }
      if (chunk.length > 0) statements.push(upsertStatement(table, columns, chunk));
    }
  }
  statements.push(`UPDATE sync_state SET seq = MAX(seq, ${backup.cursor}) WHERE id = 1;`);
  return statements;
}
