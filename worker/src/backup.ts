import {
  BACKUP_FORMAT,
  BACKUP_PREFIX,
  BACKUP_TABLES,
  BACKUP_VERSION,
  backupKey,
  keysToPrune,
  MAX_BACKUP_BYTES,
  type Backup,
  type BackupRow,
} from '../scripts/backup-format.mjs';

/**
 * Volledige kopie van de gesyncte tabellen (incl. tombstones en server_seq) plus de cursor,
 * in één D1-batch: één consistente momentopname.
 */
export async function createBackup(db: D1Database, nowMs: number): Promise<Backup> {
  const out = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT seq FROM sync_state WHERE id = 1'),
    ...BACKUP_TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY server_seq, id`)),
  ]);
  const cursor = Number(out[0]?.results[0]?.seq ?? 0);
  const tables = Object.fromEntries(
    BACKUP_TABLES.map((t, i) => [t, (out[i + 1]?.results ?? []) as BackupRow[]]),
  );
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date(nowMs).toISOString(),
    cursor,
    tables,
  };
}

async function listBackupKeys(kv: KVNamespace): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list({ prefix: BACKUP_PREFIX, ...(cursor ? { cursor } : {}) });
    keys.push(...page.keys.map((k) => k.name));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return keys;
}

export interface BackupResult {
  readonly key: string;
  readonly bytes: number;
  readonly rows: number;
  readonly pruned: number;
}

/**
 * De wekelijkse back-up: momentopname naar BACKUP_KV, daarna alle versies behalve de
 * nieuwste 8 weg. Pas opruimen NA een geslaagde write; een te grote back-up gooit (en wist
 * dus niets). Logt alleen aantallen, nooit inhoud.
 */
export async function runBackup(
  db: D1Database,
  kv: KVNamespace,
  nowMs: number,
): Promise<BackupResult> {
  const backup = await createBackup(db, nowMs);
  const json = JSON.stringify(backup);
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > MAX_BACKUP_BYTES) {
    throw new Error(`Back-up is ${bytes} bytes, meer dan de KV-limiet; niets geschreven.`);
  }
  const key = backupKey(backup.createdAt);
  await kv.put(key, json);

  const prune = keysToPrune(await listBackupKeys(kv));
  await Promise.all(prune.map((k) => kv.delete(k)));

  const rows = Object.values(backup.tables).reduce((n, r) => n + r.length, 0);
  return { key, bytes, rows, pruned: prune.length };
}
