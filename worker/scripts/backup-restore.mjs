// Zet een back-up uit BACKUP_KV terug in een LEGE D1-database (fase 7).
//
//   npm run restore           → lokale dev-omgeving (/.wrangler/state)
//   npm run restore:remote    → PRODUCTIE (Cloudflare D1 + BACKUP_KV, --env production)
//
// Kiest een versie (standaard de nieuwste), controleert het formaat en of de doeldatabase
// leeg is (alleen de seed), vraagt bevestiging, zet de rijen terug met hun originele
// server_seq en vergelijkt daarna het aantal rijen per tabel.
//
// Alleen voor de test of een handmatige uitzondering (via node, NIET via `npm run … --`,
// zie CLAUDE.md over PowerShell):
//   --persist-to <map>   lokale doeldatabase in een andere map (bv. een verse, lege D1)
//   --kv-persist-to <map> lokale BACKUP_KV in een andere map (standaard ../.wrangler/state)
//   --file <pad>         back-up uit een bestand i.p.v. uit KV
//   --yes                geen vragen (neemt de nieuwste versie)
//
// Toont alleen sleutels en aantallen, nooit inhoud. Gebruikt alleen wrangler.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import {
  BACKUP_PREFIX,
  BACKUP_TABLES,
  parseBackup,
  restoreAllowed,
  restoreStatements,
  rowCounts,
  TARGET_STATE_SQL,
} from './backup-format.mjs';

const workerDir = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const remote = flag('--remote');
const yes = flag('--yes');
const file = option('--file');
const persistTo = option('--persist-to') ?? '../.wrangler/state';
const kvPersistTo = option('--kv-persist-to') ?? '../.wrangler/state';
if (remote && (option('--persist-to') || option('--kv-persist-to'))) {
  throw new Error('--persist-to/--kv-persist-to gelden alleen lokaal.');
}
// Remote = ALTIJD productie: het top-level blok heeft geen productie-ID's.
const d1Where = remote
  ? ['--remote', '--env', 'production']
  : ['--local', '--persist-to', persistTo];
const kvWhere = remote
  ? ['--remote', '--env', 'production']
  : ['--local', '--persist-to', kvPersistTo];
const where = remote ? 'PRODUCTIE' : `lokaal (${persistTo})`;

function wrangler(args) {
  const result = spawnSync('npx', ['wrangler', ...args], {
    cwd: workerDir,
    encoding: 'utf8',
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    console.error(result.stderr);
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} is mislukt (zie hierboven).`);
  }
  return result.stdout;
}

/** JSON uit wrangler-uitvoer (er kan een banner vóór staan). */
function jsonFrom(out) {
  const start = out.search(/[[{]/);
  return JSON.parse(start >= 0 ? out.slice(start) : 'null');
}

function query(sql) {
  const out = wrangler([
    'd1',
    'execute',
    'DB',
    '--json',
    '--command',
    JSON.stringify(sql),
    ...d1Where,
  ]);
  return jsonFrom(out)[0].results;
}

function executeFile(sql) {
  const dir = mkdtempSync(path.join(tmpdir(), 'krachttracker-'));
  const f = path.join(dir, 'restore.sql');
  writeFileSync(f, sql);
  try {
    wrangler(['d1', 'execute', 'DB', '--yes', `--file=${f}`, ...d1Where]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function ask(rl, question) {
  return (await rl.question(question)).trim();
}

async function loadBackup(rl) {
  if (file) return { key: path.basename(file), text: readFileSync(file, 'utf8') };
  const keys = jsonFrom(
    wrangler([
      'kv',
      'key',
      'list',
      '--binding',
      'BACKUP_KV',
      '--prefix',
      BACKUP_PREFIX,
      ...kvWhere,
    ]),
  )
    .map((k) => k.name)
    .sort()
    .reverse();
  if (keys.length === 0) throw new Error(`Geen back-ups gevonden in BACKUP_KV (${where}).`);
  let key = keys[0];
  if (!yes) {
    console.warn('Beschikbare back-ups (nieuwste eerst):');
    keys.forEach((k, i) => console.warn(`  ${i + 1}. ${k.slice(BACKUP_PREFIX.length)}`));
    const answer = await ask(rl, 'Welke versie? [1] ');
    const n = answer === '' ? 1 : Number(answer);
    if (!Number.isInteger(n) || n < 1 || n > keys.length) throw new Error('Ongeldige keuze.');
    key = keys[n - 1];
  }
  const text = wrangler([
    'kv',
    'key',
    'get',
    JSON.stringify(key),
    '--binding',
    'BACKUP_KV',
    '--text',
    ...kvWhere,
  ]);
  return { key, text };
}

const rl = yes ? null : createInterface({ input: process.stdin, output: process.stderr });
try {
  const { key, text } = await loadBackup(rl);
  const backup = parseBackup(text.slice(text.indexOf('{')));
  const expected = rowCounts(backup);

  const target = query(TARGET_STATE_SQL)[0];
  const allowed = restoreAllowed(
    { seq: Number(target.seq), userRows: Number(target.userRows) },
    backup,
  );
  if (!allowed.ok) throw new Error(`Restore geweigerd (${where}): ${allowed.reason}`);

  console.warn(`\nBack-up ${key} (cursor ${backup.cursor}) → ${where}`);
  for (const t of BACKUP_TABLES) console.warn(`  ${t.padEnd(14)} ${expected[t]}`);
  if (!yes) {
    const word = remote ? 'HERSTEL' : 'ja';
    const answer = await ask(rl, `\nTyp "${word}" om terug te zetten: `);
    if (answer !== word) throw new Error('Afgebroken, er is niets veranderd.');
  }

  executeFile(restoreStatements(backup).join('\n'));

  const counts = query(
    `SELECT ${BACKUP_TABLES.map((t) => `(SELECT COUNT(*) FROM ${t}) AS ${t}`).join(', ')}, (SELECT seq FROM sync_state WHERE id = 1) AS seq`,
  )[0];
  let ok = Number(counts.seq) === backup.cursor;
  console.warn(`\nNa de restore (verwacht → werkelijk), cursor ${backup.cursor} → ${counts.seq}:`);
  for (const t of BACKUP_TABLES) {
    const same = Number(counts[t]) === expected[t];
    ok &&= same;
    console.warn(`  ${t.padEnd(14)} ${expected[t]} → ${counts[t]}${same ? '' : '   ⚠ VERSCHIL'}`);
  }
  if (!ok) {
    process.exitCode = 1;
    console.error('\nAantallen wijken af: controleer de database voor je verder gaat.');
  } else {
    console.warn('\nRestore geslaagd. Toestellen die ná deze back-up synchroniseerden krijgen');
    console.warn('fullResync en pushen hun nieuwere rijen automatisch opnieuw.');
  }
} finally {
  rl?.close();
}
