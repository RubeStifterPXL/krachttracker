// Voert SQL uit op de D1-database via wrangler: lokaal (dev) of --remote (productie).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workerDir = fileURLToPath(new URL('..', import.meta.url));

/**
 * @param {string} sql     Mag GEEN leesbare geheimen bevatten (alleen hashes): wrangler kan
 *                         de SQL tonen en bewaart ze lokaal in een tijdelijk bestand.
 * @param {{ remote: boolean }} options
 */
export function executeSql(sql, { remote }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'krachttracker-'));
  const file = path.join(dir, 'query.sql');
  writeFileSync(file, sql);
  try {
    const args = ['wrangler', 'd1', 'execute', 'DB', '--yes', `--file=${file}`];
    // Remote = ALTIJD productie: het top-level blok heeft geen productie-ID's.
    args.push(
      ...(remote
        ? ['--remote', '--env', 'production']
        : ['--local', '--persist-to', '../.wrangler/state']),
    );
    const result = spawnSync('npx', args, { cwd: workerDir, encoding: 'utf8', shell: true });
    if (result.status !== 0) {
      console.error(result.stdout);
      console.error(result.stderr);
      throw new Error('wrangler d1 execute is mislukt (zie hierboven).');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const isRemote = process.argv.includes('--remote');
