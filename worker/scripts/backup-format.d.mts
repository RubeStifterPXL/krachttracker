export type DbValue = string | number | null;
export type BackupRow = Record<string, DbValue> & {
  id: string;
  updated_at: string;
  server_seq: number;
};

export interface Backup {
  format: 'krachttracker-backup';
  version: 1;
  /** ISO-8601 UTC met ms. */
  createdAt: string;
  /** sync_state.seq op het moment van de back-up. */
  cursor: number;
  /** Ruwe D1-rijen per gesyncte tabel (incl. tombstones en server_seq). */
  tables: Record<string, BackupRow[]>;
}

export const BACKUP_FORMAT: 'krachttracker-backup';
export const BACKUP_VERSION: 1;
export const BACKUP_PREFIX: string;
export const BACKUP_KEEP: number;
export const MAX_BACKUP_BYTES: number;
export const MAX_STATEMENT_BYTES: number;
export const BACKUP_TABLES: readonly string[];
export const TARGET_STATE_SQL: string;
export const SNAPSHOT_SQL: readonly string[];

export function backupFromSnapshot(createdAt: string, results: readonly unknown[][]): Backup;

export function backupKey(createdAt: string): string;
export function keysToPrune(keys: readonly string[], keep?: number): string[];
export function parseBackup(input: unknown): Backup;
export function rowCounts(backup: Backup): Record<string, number>;
export function restoreAllowed(
  target: { seq: number; userRows: number },
  backup: Backup,
): { ok: true } | { ok: false; reason: string };
export function restoreStatements(backup: Backup, maxBytes?: number): string[];
