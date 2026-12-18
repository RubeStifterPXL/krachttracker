// Momentopname van de database naar een LOKAAL bestand, in hetzelfde formaat als de
// wekelijkse back-up in KV. Handig vóór een migratie of als extra kopie op de laptop.
//
//   npm run backup:file           → lokale dev-database
//   npm run backup:file:remote    → PRODUCTIE (alleen lezen)
//
// Het bestand komt in /backups (staat in .gitignore: persoonlijke data, nooit in git).
// Terugzetten: zie backup-restore.mjs (--file). Toont alleen aantallen, nooit inhoud.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { backupFromSnapshot, backupKey, rowCounts, SNAPSHOT_SQL } from './backup-format.mjs';
import { d1Query, workerDir } from './wrangler-run.mjs';

const remote = process.argv.includes('--remote');
// Remote = ALTIJD productie: het top-level blok heeft geen productie-ID's.
const where = remote
  ? ['--remote', '--env', 'production']
  : ['--local', '--persist-to', '../.wrangler/state'];

const createdAt = new Date().toISOString();
const backup = backupFromSnapshot(createdAt, d1Query(SNAPSHOT_SQL.join('; '), where));

const dir = path.join(workerDir, '..', 'backups');
mkdirSync(dir, { recursive: true });
const name = `${remote ? 'productie' : 'lokaal'}-${backupKey(createdAt).replaceAll(':', '-')}.json`;
const file = path.join(dir, name);
writeFileSync(file, JSON.stringify(backup));

console.warn(
  `${remote ? 'PRODUCTIE' : 'Lokaal'}: momentopname (cursor ${backup.cursor}) → ${file}`,
);
for (const [t, n] of Object.entries(rowCounts(backup))) console.warn(`  ${t.padEnd(14)} ${n}`);
