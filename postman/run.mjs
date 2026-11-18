// Draait de Postman-collectie tegen `npm run dev` met een tijdelijke lokale dev-sessie.
//   npm run test:api
// 1. dev-session maakt een sessie in de lokale D1 (token in /.dev-session, door git genegeerd);
// 2. het token gaat als --env-var mee (komt dus nooit in de collectie of environment);
// 3. daarna worden de sessie en de nep-passkey weer verwijderd, ook als de run faalt.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (cmd, args) =>
  spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

const created = run('node', ['worker/scripts/dev-session.mjs']);
if (created.status !== 0) process.exit(created.status ?? 1);

let status;
try {
  const token = readFileSync(`${root}.dev-session`, 'utf8').trim();
  status =
    run('postman', [
      'collection',
      'run',
      'postman/collections/krachttracker-api.postman_collection.json',
      '-e',
      'postman/environments/local.postman_environment.json',
      '--env-var',
      `sessionToken=${token}`,
    ]).status ?? 1;
} finally {
  run('node', ['worker/scripts/dev-session.mjs', '--remove']);
}
// Geen status (bv. token onleesbaar) = mislukt, nooit stil 0.
process.exit(status ?? 1);
