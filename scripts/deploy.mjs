// HET ENIGE DEPLOY-PAD naar productie (CLAUDE.md: nooit `wrangler deploy` zonder
// --env production).
//
//   npm run deploy               → echte deploy naar https://krachttracker.rubestifter.workers.dev
//   npm run deploy -- --dry-run  → alles behalve uploaden (niets verandert in Cloudflare)
//
// Stappen: check (typecheck + lint + tests) → openstaande remote migraties? dan stoppen →
// schone productiebuild (CLOUDFLARE_ENV=production) → controle van de gegenereerde config →
// wrangler deploy --env production → /api/health en /api/auth/status controleren.
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PROD_ORIGIN = 'https://krachttracker.rubestifter.workers.dev';
const dryRun = process.argv.includes('--dry-run');
const root = fileURLToPath(new URL('..', import.meta.url));
const web = `${root}web`;
const worker = `${root}worker`;

function run(cmd, args, { cwd = root, env = {}, capture = false } = {}) {
  const result = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    if (capture) console.error(result.stdout, result.stderr);
    console.error(`\nDEPLOY GESTOPT: ${cmd} ${args.join(' ')} is mislukt.`);
    process.exit(1);
  }
  return result.stdout ?? '';
}

console.warn('1/6 npm run check');
run('npm', ['run', 'check']);

console.warn('2/6 openstaande migraties op productie?');
const migrations = run(
  'npx',
  ['wrangler', 'd1', 'migrations', 'list', 'DB', '--remote', '--env', 'production'],
  { cwd: worker, capture: true },
);
if (/Migrations to be applied/i.test(migrations)) {
  console.error(
    'DEPLOY GESTOPT: er staan migraties open. Eerst (na nakijken): npm run db:migrate:remote',
  );
  process.exit(1);
}

console.warn('3/6 schone productiebuild');
rmSync(`${web}/dist`, { recursive: true, force: true });
run('npm', ['run', 'build', '-w', 'web'], { env: { CLOUDFLARE_ENV: 'production' } });

console.warn('4/6 controle gegenereerde config');
const redirect = JSON.parse(readFileSync(`${web}/.wrangler/deploy/config.json`, 'utf8'));
const built = JSON.parse(readFileSync(`${web}/.wrangler/deploy/${redirect.configPath}`, 'utf8'));
if (built.name !== 'krachttracker' || built.vars?.APP_ORIGIN !== PROD_ORIGIN) {
  console.error('DEPLOY GESTOPT: de build is geen productie-config.');
  process.exit(1);
}

console.warn(`5/6 wrangler deploy --env production${dryRun ? ' --dry-run' : ''}`);
run('npx', ['wrangler', 'deploy', '--env', 'production', ...(dryRun ? ['--dry-run'] : [])], {
  cwd: web,
});
if (dryRun) {
  console.warn('Dry-run: niets geüpload.');
  process.exit(0);
}

console.warn('6/6 controle na deploy');
const health = await fetch(`${PROD_ORIGIN}/api/health`);
const status = await fetch(`${PROD_ORIGIN}/api/auth/status`).then((r) => r.json());
console.warn(`  /api/health: ${health.status}`);
console.warn(`  /api/auth/status: ${JSON.stringify(status)}`);
if (health.status !== 200) process.exit(1);
